module.exports = {
  apps: [
    {
      name: 'bot-maharaj',
      script: 'src/server.js',
      instances: 1, // Required: single instance per process to preserve isolated Baileys WhatsApp sockets
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '900M',
      env: {
        NODE_ENV: 'production',
        PORT: 3000
      }
    }
  ]
};
