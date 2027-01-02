# am-dl

am-dl is a web app that you can host yourself. Paste an Apple Music link to save songs and albums in **AAC** or **Dolby Atmos**, or music videos in up to **4K**. Processing and tagging happen in the browser.

Downloads need a media service. [am-dl-webapi](https://github.com/am-dl/am-dl-webapi) is made for am-dl and works with all of these formats.

For any help, join our discord: https://discord.com/invite/RQFt3y8dYj

> [!NOTE]
> **Apple Lossless** and **Radio Episodes** are not included yet in Open Build 0.0.1, but support for both is planned.
>
> Developers are welcome to contribute to this project through pull requests, or adapt it to their own needs.

## Features

- **Songs, albums and music videos** from Apple Music and Apple Music Classical
- **AAC, Dolby Atmos**, binaural and downmix
- **Whole albums** or only the tracks you pick, saved as a ZIP
- **Tags, cover art and lyrics** inside the file, or lyrics and artwork as separate files
- **Subtitles** for music videos
- **Custom names** for files and folders

**Playlist and artist links** don't work yet, but support for both is planned for a future release.

## Screenshots

| | |
| --- | --- |
| ![An album opened in am-dl](public/screenshots/image2.png) | ![Downloading four tracks from an album](public/screenshots/image1.png) |
| ![Downloading a music video](public/screenshots/mvdownloading.png) | ![File and folder names in Settings](public/screenshots/settings.png) |

## Usage

Paste a link and press **Archive**. You get AAC by default. For Dolby Atmos, put `-atmos` before the link. Use `-b` for binaural or `-d` for downmix.

```
-atmos https://music.apple.com/us/album/1573250333
```

## Setting up

You need:

- [Node.js](https://nodejs.org) 22.19 or newer
- An Apple Music account with an active subscription
- A media service, such as [am-dl-webapi](https://github.com/am-dl/am-dl-webapi). 4K music videos also need a `.prd` device file there.
- A Cloudflare account, if you want to put the site online

### 1. Install

```sh
git clone https://github.com/am-dl/am-dl.git
cd am-dl
npm install
```

### 2. Copy your Apple Music token

Sign in at [music.apple.com](https://music.apple.com) and press F12. Under **Application** (Chrome, Edge) or **Storage** (Firefox), open **Cookies** and copy the value of `media-user-token`.

> [!WARNING]
> This token gives access to your account, so **don't share it**. It expires after a while. When that happens, copy a new one and run setup again.

### 3. Enter your settings

```sh
npm run setup
```

| It asks for | What to enter |
| --- | --- |
| Country | The two letters in your account's Apple Music links, such as `us` |
| `MEDIA_USER_TOKEN` | The token from step 2 |
| `AAC_API`, `ATMOS_API`, `MV_API` | The address of your media service. With am-dl-webapi, it's the same for all three. |
| `AAC_TOKEN`, `ATMOS_TOKEN`, `MV_TOKEN` | The `API_TOKEN` of your media service, if it has one |

If the site will be online, the media service needs a public `https://` address and should have a token. On your own computer, `http://localhost:8000` works too.

The country is saved in `country.js` and the rest in `.dev.vars`. **Never commit `.dev.vars`.** The less common settings are explained in [.env.example](.env.example).

### 4. Start it

**On your computer:**

```sh
npm run build
npm run preview
```

Then open http://localhost:8788.

**Online, with Cloudflare Pages:**

```sh
npx wrangler login
npm run deploy
```

Run `npm run deploy` again after every change, including a new token. For Vercel, Netlify or your own server, see [adapters](adapters/README.md).

> [!NOTE]
> am-dl has no sign-in, so anyone with the link can download through your site. This uses your Apple Music subscription and media services, but visitors never see your tokens. To add a sign-in or limits, see [Public sites](adapters/README.md#public-sites).

### If something doesn't work

- **`Server misconfigured: Missing secrets.`**: `AAC_API` isn't set.
- **`Forbidden`**: add your site's address to `ALLOWED_ORIGINS` in `.dev.vars`.
- **Songs open but aren't available**: check the country in `country.js`.

For anything else, ask on our [Discord](https://discord.gg/RQFt3y8dYj).

## For developers

You can use your own media service. The requests and answers it needs are in [server/routes/prepare](server/routes/prepare).

## Built with

[mp4processor](https://github.com/am-dl/mp4processor), [subtitlejs](https://github.com/am-dl/subtitlejs), [mp4decrypt-wasm](https://github.com/am-dl/mp4decrypt-wasm) (compiled from [Bento4](https://github.com/axiomatic-systems/Bento4)), [FFmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm), [JSZip](https://github.com/Stuk/jszip) and [Ionicons](https://github.com/ionic-team/ionicons).

## License

Licensed under [GPL-3.0](LICENSE).

am-dl is an independent project and is not affiliated with, endorsed by, or sponsored by Apple Inc. Apple Music and iTunes are trademarks of Apple Inc.
