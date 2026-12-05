const repo = require('../db/repositories');

class CustomerQueueManager {
  constructor() {
    this.chains = new Map(); // key: `${businessId}::${jid}` -> Promise
    this.recentIds = new Set();
    this.workerTimer = null;
    this.handler = null;
  }

  setHandler(fn) {
    this.handler = fn;
  }

  isDuplicateInMemory(businessId, externalId) {
    if (!externalId) return false;
    const key = `${businessId}::${externalId}`;
    if (this.recentIds.has(key)) return true;
    this.recentIds.add(key);
    if (this.recentIds.size > 10000) {
      const keep = Array.from(this.recentIds).slice(-5000);
      this.recentIds.clear();
      for (const k of keep) this.recentIds.add(k);
    }
    return false;
  }

  /**
   * Enqueues task sequentially per (businessId, customerJid) while allowing
   * different customers and different businesses to run in parallel.
   */
  enqueueCustomerTask(businessId, customerJid, taskFn) {
    const key = `${businessId}::${customerJid}`;
    const prev = this.chains.get(key) || Promise.resolve();
    const current = prev
      .catch(() => {})
      .then(() => taskFn());

    this.chains.set(key, current);
    current.finally(() => {
      if (this.chains.get(key) === current) {
        this.chains.delete(key);
      }
    }).catch(() => {});

    return current;
  }

  /**
   * Persists an inbound message job into PostgreSQL and processes it immediately
   * inside the per-customer ordered queue. If the process restarts mid-flight,
   * the durable background worker picks up any remaining 'pending' jobs.
   */
  async dispatchInboundMessage(businessId, customerJid, payload) {
    const job = await repo.enqueueJob(businessId, 'inbound_message', customerJid, payload);
    return this.enqueueCustomerTask(businessId, customerJid, async () => {
      if (!this.handler) return;
      try {
        await this.handler(businessId, customerJid, payload);
        await repo.markJobCompleted(job.id);
      } catch (err) {
        await repo.markJobFailed(job.id, err.message, 5);
        throw err;
      }
    });
  }

  startDurableWorker(intervalMs = 5000) {
    if (this.workerTimer) return;
    this.workerTimer = setInterval(() => {
      this.drainPendingJobs().catch(err => {
        console.error('[QUEUE_WORKER_ERROR]', err.message);
      });
    }, intervalMs);
    if (this.workerTimer.unref) this.workerTimer.unref();
  }

  stopDurableWorker() {
    if (this.workerTimer) {
      clearInterval(this.workerTimer);
      this.workerTimer = null;
    }
  }

  async drainPendingJobs() {
    if (!this.handler) return;
    const jobs = await repo.claimPendingJobs(10);
    if (!jobs.length) return;

    await Promise.all(
      jobs.map(job =>
        this.enqueueCustomerTask(job.business_id, job.customer_jid, async () => {
          try {
            if (job.job_type === 'inbound_message') {
              await this.handler(job.business_id, job.customer_jid, job.payload || {});
            }
            await repo.markJobCompleted(job.id);
          } catch (err) {
            await repo.markJobFailed(job.id, err.message, 10);
          }
        })
      )
    );
  }
}

module.exports = new CustomerQueueManager();
