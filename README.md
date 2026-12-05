# Onshelf Bin Tool (v3)

Mobile se bin + product scan, computer par live data, **login + admin/user roles**, user-wise / date-wise / week-wise Excel reports.
App English aur हिन्दी dono mein hai (upar right mein language button).

## Pehli baar (ya upgrade) — GitHub par
1. Zip kholo. `onshelf-tool` folder ke **andar ki saari files aur `api` folder** repo mein upload karo (folder khud nahi). Purani files overwrite ho jayengi.
   - `api/saves.js`, `api/sessions.js`, `api/draft.js` ab sirf safe "gone" jawab dete hain (purane endpoint band).
2. Commit karo. Vercel apne aap deploy kar dega.

## Vercel settings
- **Environment Variables → `APP_PIN`**: ab ye **Admin ka password** hai. Admin login: naam `admin`, PIN = APP_PIN. Mazboot PIN rakho. (Badalne par sab log out ho jate hain.)
- Upstash database waisa hi rahega (KV_REST_API_URL / KV_REST_API_TOKEN).
- Optional: `APP_TZ_OFFSET` (minutes). Default 330 = India (IST). Saari tarikhen isi time se banti hain.
- Optional speed-up: Settings → Functions → **Function Region** = Mumbai (Upstash bhi Mumbai mein hai).
- Env variable badalne ke baad Redeploy karna zaroori hai.

## Use kaise karein
- **Admin** → `admin` + APP_PIN se login → **Users** tab → **+ Add user** (naam, PIN, role, permission).
- **Role**: *Admin* = users sambhalta hai, sab kuch dekhta/delete karta hai, reports banata hai. *User* = scan, save, onshelf complete; sirf apna kaam dekhta hai; delete nahi kar sakta.
- Admin har user ke liye "scan kiye item hata sakta hai" ki permission de ya hata sakta hai. User ko band (disable) ya delete bhi kar sakta hai (turant log out).
- **Reports** tab (admin): User-wise (chips), Date / Week / Month preset ya apni tarikhen → **Download report (Excel)**.
  Excel mein: Summary (user-wise + week-wise), Date-wise, User × Date, Sessions, Detail, aur har user ki apni sheet (date-wise subtotal ke saath).
- Har onshelf ki alag Excel (S.No, SKU, QTY, BIN) bhi download hoti hai — user apni, admin kisi ki bhi.

## Purana test data
Naya system naye keys (`onshelf2:*`) use karta hai, isliye pehle ka test data dikhega nahi (Upstash mein padha rahega, kuch bigadta nahi).

## Free limit (Upstash 500,000 commands/month)
Andaaza: ~10 user, har din ~30 bin/user, 8 ghante => lagbhag 2.5 lakh commands/month. 20+ user ho to Upstash dashboard mein usage dekhte rehna.
