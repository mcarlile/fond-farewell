# Fond Farewell

A small website that packages up the tribute-video workflow:

1. **About them**: name, years and an opening line for the title card.
2. **Add memories**: pick home videos and photos from **Google Drive** (Google Picker), **Google Photos** (Photos Picker API), or drop files and folders from your computer.
3. **Find their face**: tap 2–3 clear photos of the person (ideally from different decades), then tap their face. This is the browser version of `build_ref.py`.
4. **Review moments**: every photo and sampled video frame is checked against those faces (like `scan4.py`). Video hits are merged into moments with padding (like `segs.py`). A strictness slider re-filters instantly, and you untick anything that isn't them.
5. **Previews**: five live 30-second previews play side by side from the same moments. Click one to watch it large, scrub it, add music, or **save it as a video** (MP4 in Chrome/Edge, otherwise WebM).

| Look | What it is |
|---|---|
| **Gentle film** (our design) | The v2 tribute look: black stage, softly rounded panels in 1–3 layouts that fade in with a short drift and stagger, slow push-in, half-strength grain, faint flicker, soft vignette, rare dust. |
| Vintage film | The earlier v4 look: slide-in panels, sepia grade, heavier grain, flicker, dust and scratches, gate weave. |
| Home projector | Warm slide-projector light, one or two pictures at a time, slide-change dips, light leak. |
| Through the years | The clean navy v1 layout with a year marker under each group. |
| Classic slideshow | Full screen, one memory at a time, pan-and-zoom toward their face, long dissolves. |

Photos are cropped toward the detected face so heads aren't cut off. Clips play the part of each moment centred on the best-matching frame.

## Privacy

Everything runs in the browser. Face recognition uses `@vladmandic/face-api` (TensorFlow.js, models bundled in `public/models`). Media is never stored: the small Node server only relays Google Drive / Google Photos bytes to your own browser so videos can stream and seek. Your Google token is kept in server memory for at most an hour and never written to disk.

## Run it

Needs Node 18 or newer. There are no runtime dependencies.

```bash
node server.js            # http://localhost:8787, local files only
```

To turn on Google Drive and Google Photos:

```bash
GOOGLE_CLIENT_ID=xxxx.apps.googleusercontent.com \
GOOGLE_API_KEY=AIza... \
GOOGLE_APP_ID=123456789012 \
node server.js
```

### One-time Google Cloud setup (about 10 minutes)

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project.
2. **APIs & Services → Library**: enable **Google Drive API**, **Google Picker API** and **Photos Picker API**.
3. **OAuth consent screen** (Google Auth Platform): choose *External*, fill in the app name, and add these scopes:
   - `https://www.googleapis.com/auth/drive.file`
   - `https://www.googleapis.com/auth/photospicker.mediaitems.readonly`
   
   Leave it in **Testing** and add the Google accounts of family members who'll use it as **test users** (up to 100). Both scopes are non-restricted, so no security review is needed even if you publish it later.
4. **Credentials → Create credentials → OAuth client ID → Web application**. Under *Authorized JavaScript origins* add `http://localhost:8787` (and your real domain if you host it). Copy the client ID into `GOOGLE_CLIENT_ID`.
5. **Credentials → Create credentials → API key**. Restrict it to the Google Picker API and your site's address. Put it in `GOOGLE_API_KEY`.
6. Your **project number** (Cloud console home page) goes in `GOOGLE_APP_ID`. The Drive Picker needs it so the files you pick are shared with the app.

### Hosting it for others

Any Node host works (Render, Fly.io, Railway, a small VM). Set the three environment variables and `PORT`, serve it over HTTPS, and add the HTTPS origin to the OAuth client.

## Tips

- **Drive:** open a folder in the picker and press Ctrl/⌘‑A to select everything in it.
- **Google Photos:** if you've named their face in Google Photos, search their name in the picker window to select their photos quickly.
- **Reference faces matter most.** One photo from each era (young, middle age, later years) finds far more matches than a single recent portrait.
- Browsers can't play AVI, MPEG‑2 or some old camcorder formats, and most can't open HEIC photos from a computer (HEIC from Drive and Google Photos works). Convert those to MP4/JPEG first.
- Scanning speed depends on the computer's graphics card. A 30‑minute tape takes a few minutes on a typical laptop.

## Files

```
server.js            static site + /config.json + /api/session + /api/media (Drive/Photos streaming proxy)
public/index.html    the five-step page
public/js/app.js     UI flow
public/js/google.js  Google sign-in, Drive Picker, Photos Picker API
public/js/faces.js   reference faces, photo/video scanning, segment merging
public/js/plan.js    picking moments for 30 s, layouts and timing
public/js/looks.js   the five looks
public/js/effects.js grain, flicker, vignette, dust, light leak, gate weave
public/js/player.js  real-time canvas player + video export
test/e2e.cjs         headless Chrome smoke test with local files
```
