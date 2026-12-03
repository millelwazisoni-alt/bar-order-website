# Deploying to a server (Ubuntu 24.04)

Check commands against the current Node.js, Caddy and pm2 docs, since versions change.

1. **Domain:** add an A record (for example `orders.yourdomain.co.za`) pointing at the server's IP.
2. **Secure the server:** log in as root, run `adduser deploy`, `usermod -aG sudo deploy`, `rsync --archive --chown=deploy:deploy ~/.ssh /home/deploy`, then `ufw allow OpenSSH`, `ufw allow 80`, `ufw allow 443`, `ufw --force enable`. Log in as `deploy`.
3. **Install Node and tools:**
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt install -y nodejs build-essential python3 git sqlite3
   ```
4. **Get the code** (use a deploy key or token for a private repo):
   ```bash
   git clone https://github.com/YOUR-USERNAME/YOUR-REPO.git bar-orders
   cd bar-orders && npm ci --omit=dev
   cp .env.example .env && chmod 600 .env && nano .env
   mkdir -p data backups
   ```
5. **Keep it running:**
   ```bash
   sudo npm install -g pm2
   pm2 start server.js --name bar-orders
   pm2 save && pm2 startup     # run the sudo line it prints, then pm2 save again
   ```
6. **HTTPS with Caddy:** install Caddy (see caddyserver.com/docs/install), then put this in `/etc/caddy/Caddyfile` and run `sudo systemctl reload caddy`:
   ```
   orders.yourdomain.co.za {
       reverse_proxy localhost:3000 {
           flush_interval -1
       }
   }
   ```
7. **Backups:** `crontab -e` and add
   `*/15 * * * * sqlite3 /home/deploy/bar-orders/data/bar.db '.backup /home/deploy/bar-orders/backups/bar-latest.db'`
8. **Updates between events:** `git pull && npm ci --omit=dev && pm2 restart bar-orders`. Never update during an event.
9. **Before real money:** finish the payment code, then check this returns 404 in live mode:
   `curl -i -X POST https://orders.yourdomain.co.za/api/mock-pay/1`
10. **Monitoring:** set an uptime monitor on `/api/menu`, and use `pm2 status` and `pm2 logs bar-orders`.
