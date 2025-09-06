# Monitor KRS UTY

Sistem pemantau KRS UTY yang akan memberikan notifikasi melalui Telegram saat mata kuliah yang diinginkan tersedia untuk diambil. Sistem ini juga dapat secara otomatis mengambil mata kuliah tersebut jika diinginkan.

## Persyaratan Sistem

### Server
- [Bun](https://bun.sh) or [Node.js](https://nodejs.org) - Runtime JavaScript/TypeScript
- [Vercel](https://vercel.com) - Platform deployment (opsional)

### Scheduler
- [Node.js](https://nodejs.org) - Runtime JavaScript
- [pnpm](https://pnpm.io) - Package manager
- [Cloudflare Workers](https://workers.cloudflare.com) - Platform untuk menjalankan scheduler (opsional)

## Cara Setup

### 1. Setup Server

1. Clone repository ini
2. Masuk ke folder `server`
3. Install dependensi dengan perintah:
   ```bash
   bun install
   ```
4. Buat file `.env` dengan variabel berikut:
   ```env
   BOT_TOKEN=Token bot Telegram
   CHAT_ID=ID chat Telegrammu
   NPM=Nomor Pokok Mahasiswa
   PASSWORD=Password akun sia.uty.ac.id
   SUBJECT_CODES=3671-20;1212-ab;6217-22  # Kode mata kuliah (pisahkan dengan ;)
   CRON_SHARED_SECRET=random-secret        # Secret key untuk keamanan
   TAKE_SUBJECTS=true                      # true = otomatis ambil mata kuliah, false = notifikasi saja
   ```
5. Jalankan server dengan:
   ```bash
   bun dev
   ```

### 2. Setup Scheduler

1. Masuk ke folder `scheduler`
2. Install dependensi:
   ```bash
   pnpm install
   ```
3. Buat file `.env` dengan variabel:
   ```env
   CRON_SHARED_SECRET=random-secret        # Harus sama dengan server
   SERVER_TRIGGER_ENDPOINT=https://your-server-url/api/cronjob
   ```
4. Jalankan scheduler:
   ```bash
   pnpm dev
   ```

## Konfigurasi Cron Job

### Local Development
Secara default, scheduler akan menjalankan pengecekan setiap 2 menit sekali. Untuk mengubah interval, buka file `scheduler/src/index.ts` dan sesuaikan konfigurasi cron:

```ts
export default {
  // Contoh: setiap 2 menit
  scheduled: "*/2 * * * *",
  // Contoh: setiap 5 menit
  // scheduled: "*/5 * * * *",
  // Contoh: setiap jam
  // scheduled: "0 * * * *",
}
```

### Cloudflare Workers
Saat mendeploy ke Cloudflare Workers, kamu bisa mengatur cron trigger melalui `wrangler.jsonc`:

```jsonc
{
  "triggers": {
    "crons": ["*/2 * * * *"] // Setiap 2 menit
  }
}
```

Format Cron yang didukung:
- `* * * * *` = setiap menit
- `*/2 * * * *` = setiap 2 menit
- `*/5 * * * *` = setiap 5 menit
- `0 * * * *` = setiap jam
- `0 */2 * * *` = setiap 2 jam
- `0 0 * * *` = setiap hari jam 00:00

## Deployment

### Server
Kamu dapat mendeploy server ke Vercel atau platform lain yang mendukung Bun runtime.

### Scheduler
Scheduler dapat dideploy ke Cloudflare Workers untuk monitoring 24/7. Pastikan untuk:
1. Setup Cloudflare Workers dengan `wrangler login`
2. Sesuaikan konfigurasi di `wrangler.jsonc`
3. Deploy dengan perintah:
   ```bash
   pnpm deploy
   ```

## Catatan Penting
- Pastikan `CRON_SHARED_SECRET` pada server dan scheduler sama
- Bot Telegram harus sudah dibuat melalui [@BotFather](https://t.me/BotFather)
- Untuk mendapatkan `CHAT_ID`, kirim pesan ke [@userinfobot](https://t.me/userinfobot)
- Kode mata kuliah bisa didapatkan dari URL saat membuka detail mata kuliah di sia.uty.ac.id