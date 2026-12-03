# Bar order-and-collect (website, no app download)

Guests scan a QR code at an event, open this website in their phone browser, order drinks, pay, and collect when their number shows on a screen. Bar staff use a tablet page; a TV page shows ready numbers. Everything runs over HTTPS in the browser, so nothing is downloaded.

## Pages

| Page | Who uses it |
|---|---|
| `/order.html` | Guests (the QR code points here) |
| `/order.html?kiosk=1` | Kiosk screen next to a card machine |
| `/status.html?t=...` | Guest order status (opened automatically after paying) |
| `/staff.html` | Bar tablet, protected by `STAFF_PIN` |
| `/board.html` | TV at the collection point |

## Run it on your computer

Needs Node.js 20.12 or newer.

```bash
npm install
cp .env.example .env     # then edit .env (set STAFF_PIN)
npm start                # http://localhost:3000
npm test                 # runs the end-to-end order-flow checks
```

The menu and prices are set at the top of `server.js` and are read only the first time the database is created. Prices are in cents.

## Settings (`.env`)

| Setting | Meaning |
|---|---|
| `BASE_URL` | Your public https address, used for QR codes and payment return links |
| `STAFF_PIN` | PIN for the staff tablet. Use a long, unique one. |
| `EVENT_NAME`, `BAR_NAME` | Names shown to guests (first run only) |
| `PAYMENT_PROVIDER` | `mock` is a fake demo payment page. **Never use it at a real event.** |
| `DB_FILE` | Where the SQLite database is stored |

## QR code

```bash
npm run qr     # writes qr/qr-order.png and qr/qr-order.svg from BASE_URL
```

Print the code large and test it on several phones before the event.

## Real payments (not finished)

The payment step is a stub. Before real money, fill in `checkout()` and `/api/webhook` in `server.js` using your payment provider's documentation, verify the webhook signature, and test with small real transactions. Do not store card numbers; the provider handles cards.

## Going live

See [docs/DEPLOY.md](docs/DEPLOY.md). Guest payments and phone features need HTTPS.

## Reports

The data is in SQLite (`bar.db`). `schema.sql` defines the tables and report views, and `queries.sql` has ready-made reports. Open the database with DB Browser for SQLite.

## Known limits

One event and one bar per server, one shared staff PIN, no load test yet, refunds are recorded but the money is returned from your provider's dashboard. Check liquor licensing and POPIA (privacy) rules before running events.

## Put it on GitHub

Create an empty **private** repository on github.com first, then:

```bash
git init
git add .
git status           # make sure .env, *.db and node_modules are NOT listed
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/YOUR-REPO.git
git push -u origin main
```

Never commit `.env`, database files or payment keys. If a key is ever committed, treat it as leaked and replace it.
