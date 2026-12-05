const { PDFParse } = require('pdf-parse');

function isValidPdfBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;
  // Standard PDF header starts with %PDF- (allow up to 1024 bytes leading whitespace per PDF spec)
  const head = buffer.subarray(0, 1024).toString('latin1');
  return head.includes('%PDF-');
}

function detectVegStatus(line = '') {
  const lower = line.toLowerCase();
  if (/\b(non[-\s]?veg|chicken|mutton|fish|prawn|prawns|egg|lamb|keema|fish|crab|beef|pork|nonveg)\b/.test(lower)) {
    return 'non-veg';
  }
  if (/\b(veg|paneer|aloo|gobi|dal|palak|mushroom|tofu|vegetarian|pure veg)\b/.test(lower)) {
    return 'veg';
  }
  return 'unknown';
}

function isLikelyCategoryHeading(line = '') {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length < 3 || trimmed.length > 48) return false;
  if (/\d/.test(trimmed)) return false;
  if (/[₹$]|rs\.?|inr/i.test(trimmed)) return false;
  const words = trimmed.split(/\s+/);
  if (words.length > 5) return false;
  const known = /(starter|appetizer|soup|salad|main\s*course|bread|roti|naan|rice|biryani|beverage|drink|dessert|sweet|chinese|indian|tandoor|pizza|pasta|burger|sandwich|snack|combo|thali|special|breakfast|tea|coffee|mocktail|shake)/i;
  if (known.test(trimmed)) return true;
  // ALL CAPS heading like "MAIN COURSE" or "STARTERS"
  if (trimmed === trimmed.toUpperCase() && /[A-Z]{3,}/.test(trimmed)) return true;
  return false;
}

function parseMenuText(rawText = '') {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map(l => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const items = [];
  let currentCategory = 'General';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Skip obvious header/footer noise
    if (/^(page\s+\d+|menu|price\s*list|gst|taxes\s+extra|thank\s+you)/i.test(line)) {
      continue;
    }

    if (isLikelyCategoryHeading(line)) {
      currentCategory = line.replace(/[:\-–—]+$/, '').trim();
      continue;
    }

    // Match patterns like:
    // "Paneer Butter Masala .... ₹249"
    // "Masala Dosa - Rs. 120"
    // "Chicken Biryani 320"
    // "Veg Fried Rice 180 /-"
    const priceMatch = line.match(
      /^(.+?)\s*(?:[-–—.|:]|\s)+\s*(?:₹|rs\.?|inr|\$)?\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:\/-)?$/i
    );

    if (priceMatch) {
      let namePart = priceMatch[1].replace(/[.·•\-–—:]+$/, '').trim();
      const priceVal = Number(priceMatch[2]);

      if (!namePart || namePart.length < 2 || Number.isNaN(priceVal) || priceVal <= 0 || priceVal > 50000) {
        continue;
      }

      // Check if description is in parentheses at end of name
      let description = '';
      const parenDesc = namePart.match(/^(.+?)\s*\(([^)]{4,80})\)$/);
      if (parenDesc) {
        namePart = parenDesc[1].trim();
        description = parenDesc[2].trim();
      }

      // Check if next line looks like a description (no price, not a category)
      const nextLine = lines[i + 1];
      if (
        !description &&
        nextLine &&
        !isLikelyCategoryHeading(nextLine) &&
        !/\d{2,5}\s*(?:\/-)?$/.test(nextLine) &&
        nextLine.length <= 110 &&
        nextLine.split(/\s+/).length >= 3
      ) {
        description = nextLine;
        i += 1;
      }

      const confidence =
        namePart.length >= 3 && priceVal >= 10 && priceVal <= 15000 ? 'high' : 'review';

      items.push({
        name: namePart,
        price: String(priceVal),
        category: currentCategory,
        description,
        vegType: detectVegStatus(`${namePart} ${description} ${currentCategory}`),
        available: true,
        confidence
      });
    }
  }

  return {
    items,
    categories: Array.from(new Set(items.map(x => x.category))),
    lineCount: lines.length
  };
}

async function extractMenuFromPdfBuffer(buffer) {
  if (!isValidPdfBuffer(buffer)) {
    throw new Error('Invalid PDF file: missing %PDF- header');
  }

  const parser = new PDFParse({ data: buffer });
  let textResult;
  try {
    textResult = await parser.getText();
  } finally {
    try { await parser.destroy(); } catch (_) {}
  }

  const rawText = String(textResult?.text || '').trim();
  const parsed = parseMenuText(rawText);

  return {
    rawText,
    pageCount: textResult?.total || textResult?.pages?.length || 1,
    ...parsed
  };
}

module.exports = {
  isValidPdfBuffer,
  parseMenuText,
  extractMenuFromPdfBuffer
};
