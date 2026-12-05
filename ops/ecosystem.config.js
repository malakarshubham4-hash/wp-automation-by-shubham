module.exports = {
  apps: [
    {
      name: 'bot-maharaj',
      script: 'src/server.js',
      instances: 1, // Single process required to own Baileys WebSocket sessions cleanly
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '900M',
      kill_timeout: 10000,
      env: {
        NODE_ENV: 'production',
        PORT: 3000
      }
    }
  ]
};
