# Images spec (D23)

On-device pictures from a description, on the iPhone, with Apple's Core ML port of Stable
Diffusion. iPhone only: the browser harness has no image engine. Code:
`apps/mobile/src/image-models.ts`, `apps/mobile/src/images.ts`, `apps/mobile/src/views/Images.tsx`,
the native module `apps/mobile/modules/fortress-images/`, and the engine
`modules/fortress-images/app/FortressImagesEngineImpl.swift`, which the config plugin
`plugins/with-mlx.js` adds to the app target with Apple's `ml-stable-diffusion` Swift package
(pinned at 1.1.1; later versions need swift-transformers 0.1.8, which cannot sit beside the 1.3.0
that MLX uses).

## 1. The model

* One model: `apple/coreml-stable-diffusion-2-1-base-palettized` on Hugging Face, pinned to commit
  `dca5f2fda9c5143c71aded72bbb4ce39f3c2cc9c`, folder `split_einsum_v2/compiled` (compiled for the
  Neural Engine). Licence: CreativeML Open RAIL++-M, which forbids some uses; the app shows the
  licence's name beside the model.
* Text-to-image needs `TextEncoder.mlmodelc`, `Unet.mlmodelc`, `VAEDecoder.mlmodelc`,
  `merges.txt` and `vocab.json`: 17 files, 1,072,887,285 bytes. The model is ready with these.
* The **photo part** (`VAEEncoder.mlmodelc`, 5 files, 68,481,311 bytes, same commit) is an extra:
  needed only to start from a photo. A new download fetches it with the rest; a model downloaded
  before it existed stays ready, and *Settings* offers **Download photo part…** for it alone.
* It is downloaded and checked exactly like an MLX model (`ModelFiles`): only when the person taps
  Download and confirms the size, only with the Internet switch on, through the network gateway
  (audit purpose `image:download`), each file checked against the size and hash the app ships
  with, into `Documents/image-models/<id>/`, left out of iPhone backups, deletable in
  *Settings → On-device models*. Audit actions: `image-download-started`, `image-download-stopped`,
  `image-download-rejected`, `image-model-ready`, `image-model-removed`.
* **There is no safety checker.** Apple's conversion of Stable Diffusion 2.1 ships none, and the
  engine runs with `disableSafety: true`. The model was trained on images from the internet and can
  make unpleasant or unsuitable pictures; the Settings note says it has no filter.

## 2. Making a picture

* Input: a description (1–1000 characters after trimming), an optional *leave out* text (0–1000),
  and a quality: Quick (12 steps), Standard (20, default), Detailed (30). Steps are kept within
  4–50. Guidance 7.5. A random 32-bit seed, recorded with the picture.
* Refused before the engine starts, with a message: empty or too long a description; the model not
  downloaded ("… Download it in Settings → On-device models."); the engine unavailable (the
  Simulator, or a build without it).
* The engine loads the model on the CPU and Neural Engine (`.cpuAndNeuralEngine`, `reduceMemory`),
  then reports `stage` (loading, generating, saving) and `progress` (step N of M) events, writes a
  512 × 512 PNG atomically to the path it was given, and ends with exactly one of `done`
  (path, width, height), `cancelled` or `error` (code, message). The first load on a phone can take
  minutes while iOS prepares the model for the Neural Engine; the screen says so.
* **Stop** cancels between steps; nothing is kept. An error keeps nothing either.
* **Starting from a photo** (needs the photo part): *Start from a photo…* opens Apple's photo
  picker (expo-image-picker), which needs no Photos permission: the app gets only the photo picked,
  cropped to a square the person chooses, as a copy in its cache. (If the photo is only in iCloud,
  iOS's Photos fetches it, as it does for any app.) The engine crops the middle square, scales it
  to 512 × 512 keeping the photo's rotation, and changes it by a *strength*: Light 0.45, Medium
  0.6 (default), Strong 0.75 (the engine accepts 0.1–0.95). The model does not follow edit
  instructions ("add a cape"): the description says what the finished picture shows, and the photo
  guides its layout and colours. The more it changes, the less faces resemble the person; the
  screen says so. The copy is deleted when another photo is picked, when it is removed, and when
  the screen closes; the photo itself is not kept with the picture. Refused without the photo part
  ("… Download it in Settings → On-device models."), or if the photo cannot be read.
* **No network**: making a picture never goes through the network gateway, whatever the switches.

## 3. Pictures

* Kept in `Documents/images/`: `<id>.png`, and `images.json`, the list, newest first, of
  `{ id, file, prompt, negative_prompt, seed, steps, guidance, model, revision, width, height,
  created_at }`, plus `from_photo: true` and `strength` for a picture started from a photo. These are the person's data: **included** in iPhone backups (unlike model files).
* Each picture can be shared through the share sheet (Save Image, Files, AirDrop, …) as a PNG named
  from its description, and deleted, after a confirmation. Audit: `image-created` (with id, model,
  steps and seed: never the description), `image-deleted`.
* *Delete all data* (Settings) deletes every picture and the list.
* Pictures are not part of the Fortress export bundle (bundle-spec) in this version; share them one
  by one.

## 4. Screens

* *Settings → On-device models → Image model*: the model, its size, licence and note; Download…
  (with the size and source to confirm), Stop, Delete….
* *Images* tab: listed only once the model is downloaded and checked. *Start from a photo…* (or
  where to get the photo part), then the photo with *Another photo…* / *Remove photo* and *How much
  to change*; description, *Leave out*, Quality, **Make picture** / **Stop**, the progress, and the
  pictures with their settings, Share… and Delete….
* *Settings → This build*: an *Image generation* row (available, with the memory iOS reports free;
  "not available in the Simulator"; or "not in this build").
