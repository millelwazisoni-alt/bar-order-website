// pm2 keeps the site running. Settings come from your .env file, so no secrets live here.
// Copy to ecosystem.config.js (git-ignored) if you want to customise it.
module.exports = { apps: [{ name: 'bar-orders', script: 'server.js' }] };
