const env = require('../config/env');

/**
 * Optional AI Escalation Handler.
 * STRICT RULE: AI is NEVER mandatory. It is ONLY invoked when:
 * 1) The business has `ai_escalation` module enabled AND `settings.aiEnabled === true`
 * 2) All rule-based FAQs, rate lists, keyword rules, and conversation flows could not handle the query
 * 3) Valid provider + API key are configured
 */
async function generateOptionalAiReply({ business, settings, contact, userMessage, faqs = [], rateLists = [], products = [] }) {
  if (!settings?.aiEnabled) {
    return { used: false, reason: 'ai_disabled' };
  }

  const provider = (settings.aiProvider || env.AI_PROVIDER || '').toLowerCase().trim();
  const apiKey = settings.aiApiKey || env.AI_API_KEY || '';
  const model = settings.aiModel || env.AI_MODEL || (provider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini');

  if (!provider || !apiKey) {
    return { used: false, reason: 'ai_not_configured' };
  }

  const faqContext = faqs
    .filter(f => f.active !== false)
    .slice(0, 15)
    .map(f => `Q: ${f.question}\nA: ${f.answer}`)
    .join('\n\n');

  const rateContext = rateLists
    .filter(r => r.available !== false)
    .slice(0, 20)
    .map(r => `${r.name}: ₹${r.price} (${r.category || 'General'}) ${r.description || ''}`)
    .join('\n');

  const productContext = products
    .filter(p => p.available !== false)
    .slice(0, 20)
    .map(p => `${p.name}: ₹${p.price} (${p.category || 'General'})`)
    .join('\n');

  const systemPrompt = [
    `You are the helpful WhatsApp assistant for "${business?.name || settings?.businessName || 'this business'}" (${business?.business_type || settings?.businessType || 'service'}).`,
    `Language preference: ${contact?.preferred_language || contact?.preferredLanguage || 'english'}.`,
    'STRICT RULES:',
    '- Answer ONLY using the business facts below. Never invent prices, slots, or availability.',
    '- NEVER confirm an appointment, table reservation, or order. Tell the customer a staff member will confirm.',
    '- NEVER diagnose medical conditions or prescribe medicines.',
    '- If the answer is not in the provided information, politely say you are transferring the query to human staff.',
    faqContext ? `\nFAQs:\n${faqContext}` : '',
    rateContext ? `\nRate List:\n${rateContext}` : '',
    productContext ? `\nProducts/Menu:\n${productContext}` : ''
  ].filter(Boolean).join('\n');

  try {
    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: String(userMessage) }] }],
          generationConfig: { maxOutputTokens: 300, temperature: 0.2 }
        }),
        signal: AbortSignal.timeout(12000)
      });
      if (!res.ok) return { used: false, reason: `gemini_http_${res.status}` };
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) return { used: false, reason: 'empty_ai_response' };
      return { used: true, reply: text, provider, model };
    }

    if (provider === 'openai' || provider === 'openai_compatible') {
      const base = (settings.aiBaseUrl || env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: String(userMessage) }
          ],
          max_tokens: 300,
          temperature: 0.2
        }),
        signal: AbortSignal.timeout(12000)
      });
      if (!res.ok) return { used: false, reason: `openai_http_${res.status}` };
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content?.trim();
      if (!text) return { used: false, reason: 'empty_ai_response' };
      return { used: true, reply: text, provider, model };
    }

    return { used: false, reason: 'unsupported_provider' };
  } catch (err) {
    return { used: false, reason: err.message };
  }
}

module.exports = {
  generateOptionalAiReply
};
