# Toolbox

SwarmUI extension with a set of small helpers. Every one can be switched on and off in **Toolbox tab > Setup** (a bottom tab of its own, next to the others). Setup has three tabs: Generate, Prompt, Pic Box.

## Prompt edit mode in the negative box

A **✎** button at the bottom right of the negative prompt box turns that box into an edit box. It gets an amber frame, and Swarm's syntax suggestions and completion work in it as in the prompt box. Use it to prepare changes to the prompt while Generate Forever runs, without touching the prompt.

- Your negative prompt is kept aside, and all images made meanwhile still use it.
- The edit box starts with a copy of the prompt. Switch off "Edit starts with a copy of the prompt" in Setup to start with an empty box.
- **✎** again or **Ctrl+Enter** ends edit mode: the negative prompt comes back as it was, and the edit text is dropped (copy what you need first).
- **↑** (left of ✎, only in edit mode) puts the edit text into the prompt box, replacing the prompt, and ends edit mode.
- Plain Enter does nothing in edit mode, except picking a suggestion from Swarm's list.
- A page reload during edit mode puts the negative prompt back too (it is kept in the browser while editing).

## Red frame for unmatched brackets

The prompt box gets a red frame as long as its `<` and `>` don't match. With a missing `>`, Swarm fills in no wildcards, `<random:...>` etc. from that tag on and shows no error; the model gets the tags as text.

## Variables

**Pairs** are two variables that get two (opposing) values in random order.

Predefined: `<var:L>` and `<var:R>` which expand to "on the left side" and "on the right side" OR "on the right side" and "on the left side", RANDOMLY.\
if you use just one of them, it's the same effect as using `<random:left,right>`

Pair Examples:

`A dog <var:L> and a cat <var:R>`\
will randomly assign Left or Right to one variable, and its opposite to the other. The interpreted prompt can be:\
`A dog on the left side and a cat on the right side` OR `A dog on the right side and a cat on the left side`

`bob <var:L>, alice <var:R>` puts them on opposite sides, randomly. Pairs are added and edited in Setup.

**Colours**:

- `<var:c1>` is a random main colour.\
- `<var:c2>` is a colour that goes with it.\

Both come from `colours.txt` in the extension folder: one main colour per line, `Name: combines with a, b, c.`.

The switched-on names are in Swarm's suggestions when you type `<var:`.

Same image seed, same picks. The prompt and the negative prompt get the same values. A `<setvar>` of the same name in the prompt wins.

## Edit autocomplete file

The button sits in the title line of the Setup popup. It opens the autocomplete word list chosen in User Settings > AutoComplete > Source in a popup. The popup is moved by its title bar and resized from its corner, and remembers both. Save writes the file and refreshes Swarm's parameter values, so the new words are can be used at once.

Settings are kept in `Data/Toolbox.json`.

## Restart button

A **↻** button between Generate's arrow button and Stop.
Click: stops the current generation and starts Generate Forever again. When nothing is running, it just starts Generate Forever.

## A Lock for the Previews Bar

The bar between the picture and the previews on its right can't be dragged. It stays where it is. Its place is measured from the window's right edge, so a smaller or larger window changes the picture's width, not the previews'.

## A picture stays chosen after a delete

Swarm's Delete moves to the picture before or after the deleted one (User Settings > Delete Image Behavior). When the deleted picture was the first or last and Image Shifting Cycles is off, Swarm can't move and nothing stays chosen. The toolbox then chooses the picture on the other side. Arrow keys and image shifting are not changed.

## After Stop, the last chosen picture comes back

When Stop ends an image whose half-done preview is in the centre, Swarm leaves that preview there, and nothing stays chosen in the column if it removes the stopped image. The toolbox shows and chooses the picture that was chosen before it. This works for Swarm's Stop, the e key and the restart button.

With no picture chosen before it (eg the column was still empty), the toolbox waits for the next image's first preview and puts that in the centre; the finished picture then replaces it. Picking a picture yourself meanwhile ends the wait.

## Keyboard Shortcuts

On the Generate page:

| Key | Does |
|---|---|
| a / d | previous / next image |
| s | star / unstar |
| q | delete |
| x x | delete (double tap within half a second) |
| e | stop |

Delete works like Swarm's own Delete button, with its "are you sure" question if that is on in your User Settings; Shift skips the question, as in Swarm.

The keys don't work while you type in a field, with Ctrl/Alt held, or while another popup is open. They are **off** to start with: switch off the same keys of any other extension first, or both fire.

## Pic Box

Toolbox tab: a list of pictures you collect to do something with later. Each Swarm has its own list (`Data/Toolbox_PicBox.json`), kept across restarts.

- Pictures come in by pasting their full paths (one per line) into the paste field, or from another program through the Swarm API call `PicBoxAdd`. A path already in the list isn't added twice; what couldn't be added is shown.
- Each row: tick box, thumbnail (click = Swarm's full view), status label, note, the PC the picture is on, picture date and model, date added, Use as init, Info (the picture's Swarm data under the row).
- Columns: click a title to sort, drag a title to move the column, drag its right edge to change the width. Row height has its own slider. Layout and sort are kept.
- Status labels (word and colour) and short names for models are set in the Toolbox Setup.
- Remove ticked takes pictures out of the list; the files are not touched.
- To panel opens the MoviePanel with the picture: with no project (or an empty one) it starts a new project with the picture as Clip 0's reference; with a project open the picture joins the project pictures.

## Model downloader names

For a Civitai link Swarm's model downloader (Utilities tab) fills "Save as" with the model's title and version name, the same for every file of that version. The toolbox puts the picked file's own name there instead (without `.safetensors`), each time the link, version or file changes. You can still type your own name before downloading.

## MoviePanel

A full-page panel over Swarm for editing VideoStages (needs the VideoStages extension). Opens with F8 or the "MoviePanel" link beside VideoStages' tab; Esc or F8 closes it.

- Three columns: clips and project pictures | the selected clip's H3 prompt fields and its join | the clip's settings, stages (model, sampling, LoRAs with a picture picker) and references. Drag the column edges to change their widths.
- The prompt fields fill templates (`Assets/h3/first_clip.txt`, `next_clip.txt`, dropdown lists in `choices.txt`), the same as the H3 Prompt Builder; the result goes into Swarm's prompt as the clip's `<videoclip[n]>` section.
- `next_clip` ends its Kept line with "the framing is not kept." by itself, for a clip after a cut or crossfade: Kept says who and where stays the same, Shot says how close the camera is. It is left out when Kept itself says something about the framing or the camera position (for example "same camera position as the picture"), and for a clip that continues the one before.
- Same for all clips (on top of a clip's stages, on by default): a change of model, steps, CFG, sampler, scheduler or attention goes to all clips, and a new clip gets those of the clip before it. Off = only the clip you are in. When clips differ, the panel says which beside the Generate buttons. Turning it on changes nothing by itself. The switch is saved with the project.
- A `next_clip` after a "continue" join gets the lines that tell H3 what the clip before is for (`<Video 1> is the preceding clip.`, `[video continuation + reference generation]`, `<Video 1> (continuation from its ending): fully_preserved - next beat.`; `Assets/h3/continue_clip.txt`). They go again when the join is changed to cut or crossfade. A clip text edited by hand is left alone, and a saved Comfy workflow gets the text without them (its frames are locked).
- Everything is written into VideoStages' own data, so its tab and Generate see every change. New clips come from VideoStages' own "+ Add clip".
- Projects (New, Open, Save, Save as) are `*.h3.json` files in `\\NAS1\Daten\#Backup AI Pics\H3 Prompts` - the H3 Prompt Builder's files open too. Open shows each project with its first picture, name, date, note, clips and LoRAs, and the start of the first clip's action. The note is typed in the Save as window.
- The panel keeps its own copy of the clips and prompts in the browser. Swarm's own memory (a cookie, about 4 KB) silently keeps an older version of a bigger project and brings it back when it rebuilds its fields; the panel then puts the last version back and says so.
- Single clips in versions: Make / Redo on a clip makes only that clip (the panel stays open and shows its moving preview, with a Stop button, above the prompt until it is done) and keeps it as v1, v2, ... in `Data/Toolbox_MovieClips` on Swarm's PC, outside Swarm's output. Nothing there is deleted except by the ✕ on a version; it asks first and takes the clip out of Swarm's previews too.
  - The row above the prompt shows the versions with their time; a click shows that version's prompt and settings in the fields, ▶ on it plays it over the right column (a "continue" from 2 s before the join). ✓ = goes into the film, Use changes it; a newly finished version is ticked by itself.
  - A version never changes. Typing over it makes a [next] beside it. Deleting the version that is in the fields leaves its prompt and settings there as a [next].
  - "Copy prompt from" beside Template fills the clip's prompt fields with those of another clip, as a new [next]; its template, pictures, LoRAs, length and stages stay. Redo makes what the fields show.
  - Enabled / Disabled on each clip in the list on the left, as in the Comfy timeline: "Make enabled clips" (top row) makes one new version of every enabled clip from what its fields show, in the film's order. A clip that continues goes on from the new version of the clip before when that is enabled too, else from its ticked one. The switches are saved with the project.
  - Works without VideoStages: on a page that has no VideoStages the panel keeps the clips itself (in the browser, and in the project file as before), adds clips itself (length, settings and LoRAs of the clip before), names pictures by their path, and its link sits at the end of Swarm's bottom row. The VideoStages switch and VideoStages' Generate are then not shown.
  - A clip that continues takes the whole prompt of the clip before: when a join is set to continue and the next clip has nothing written yet, and with "+ Continue" beside "+ Add clip", which adds a clip with everything of the last one (prompt, length, settings, LoRAs, picture) and sets the join. The yellow "clips differ" line is not shown while "Same for all clips" is off.
  - The prompt text is read back into the fields: a clip's text typed in Swarm's prompt box or in the panel's own "Clip prompt as it goes to Swarm" box (now editable) fills the fields above it. Text the template has no place for stays in the prompt and is used as it stands.
  - Approve, beside Redo, as in the Comfy timeline: the clip is done. Its card shows a green Approved in place of the switch, Make enabled clips, Make missing clips and Redo leave it alone, and its seed is locked to the ticked version's. A click on Approved takes it off. Saved with the project.
  - Seed, beside Redo: each clip has its own number, padlock and dice. Padlock open (as it starts): every run takes a new seed, the field shows in grey the one the shown version was made with. Closed: every run takes that number. A typed or rolled number counts for the next run. To try a version again with only one thing changed: click the version, close the padlock, change it, Redo. Swarm's own Seed field is only used by Generate with VideoStages.
  - While a clip is running its fields are locked; ✎ opens the next prompt (amber frame), which moves into the fields by itself when the run is over. Other clips can be written and made meanwhile: they wait in line. If a run is stopped or fails, the waiting ones do not start.
  - "Outdated" = a "continue" made from another version of the clip before than the one ticked now. Make missing clips makes what is missing or outdated; Make film does that first and then joins the ticked versions. Only the film goes into Swarm's output.
  - "No sound" (tick box beside Play film, kept in the project): the film is saved without a sound track and the panel's players are silent. The clips keep their sound, so it can be turned off again without new clips.
  - ♪ on a version = "New sound only": that version's picture stays exactly as it is and only its sound is made again, from the Sound and Music fields as they are now (node "Toolbox H3: new sound for a kept clip"). The result is a new version ("sound of v…"), the old one stays. A clip that continues another keeps the sound it took over, so the join stays. The Sound field of a new clip starts with N/A.
  - "Pic box…" under Project pictures opens the Pic box's pictures inside the panel (newest first, with its filter and label chips); a click adds a picture to the project pictures and the window stays open for more. "Add…" still takes pasted paths. While the panel is open, a video that Swarm starts by itself is paused until you go there and click play.
  - ▶ Play film plays the film from the ticked versions before it is saved. It is the film itself: the film node joins the kept clips exactly as Make film does and keeps the file beside the first clip (film_….mp4) instead of handing it to Swarm's output; the panel plays that one file. No clip is made; the first time it takes as long as the joining does, the same ticks and joins again play at once. "Go to" jumps to 2 s before a clip comes in. ▶ on a version plays only that version's own file.
  - A clip whose "Source video" (right column) is an mp4 is that video: it is copied and ticked as a version, nothing is made again; In and Out choose a part of it, "Use this video" takes the change. Followed by a cut or crossfade its own pictures and sound go into the film; a clip that continues it takes over its last frames, turned back into H3's form. It cannot itself continue the clip before. It needs the size of the other clips; the film has 24 frames per second.
- Generate without VS makes the film with the Toolbox's own ComfyUI nodes (`ComfyNodes/toolbox_h3`, loaded when Swarm starts), VideoStages is not used: a "continue" takes over the last frames of the clip before, picture and sound, locked (39, 90 or 141 frames; the lock on the sound fades out over its second half), and the film changes over in the middle of them; cut and crossfade work too. Kitchen and sparse attention (Sol) are passed on as Swarm sets them up. "Start with the picture itself" (Clip settings; the first clip, where it is on by default, and a clip after a cut or crossfade, where it is off by default) makes the clip's first picture its first frame, cut to the film's shape; off, it is only a reference. "Choose part…" beside it: drag a frame in the film's shape over the picture, and the clip starts on that part (enlarged to the film's size), which is shown under the button. The full fp16 video VAE is used, the int8 one where a PC has only that. One video comes out, through Swarm's own Generate. All clips are made in one run; nothing is kept per clip yet. Steps, CFG, sampler, seed, LoRAs and join of every clip are in the video's info (`film_clips`).
- After a reload of the page the project's pictures (references and keyframes) are put back into VideoStages, a few seconds after it is there; VideoStages itself only keeps their names and asks to reselect them. Only for pictures in Project pictures, not for video and sound files.
- Save as Comfy workflow writes the open project (as it is on screen) as a ComfyUI workflow with locked joins, for the node pack [ComfyUI-H3-TimelineLongVideos](https://github.com/SamLiu1000/ComfyUI-H3-TimelineLongVideos) (has to be installed in this Swarm's ComfyUI): texts, model, LoRAs, attention backend, size, steps, CFG, sampler, scheduler, seeds, overlap (39, 90 or 141 frames; a cut = 0, the clip starts afresh) and pictures (copied into ComfyUI's `input` folder). It goes into ComfyUI's own workflow list (`user/default/workflows`, the Workflows bar on the left of the Comfy tab); it asks before replacing one. It also sets the pack's timeline in this browser (all clips enabled, seed locks closed, the file's seeds, Approve marks cleared): reload the page before opening the workflow, then use ComfyUI's Run. Skipped clips are left out. What the workflow cannot do (several stages, upscaling, source video, own audio, keyframes, crossfade joins, Swarm's `<...>` prompt syntax, another FPS than 24) is listed and nothing is saved.
- Click a picture (project pictures, references, keyframes) to see it large over the right column while the prompt fields stay usable; mouse wheel zooms, dragging moves it, ✕ or Esc closes it.
- Sections fold; fold state, column widths and each text box's height (per clip) are kept in the browser.
- Keyframes, source video, audio, retake, relay prompts, IC-LoRAs, RefMods, voices, output and VideoStages settings show what is set; they are edited in VideoStages' own tab for now.

## Installation

Clone it into SwarmUI's extension folder:

```
cd SwarmUI/src/Extensions
git clone https://github.com/snottyone/SwarmUI-Toolbox
```

Then restart SwarmUI (it builds the extension on start). Updates come through Server → Extensions → Update like any other extension.

Swarm has no extension hooks for some of this, so the toolbox wraps Swarm's own code there: the `var` tag (variables) and `getGenInput` (edit mode). A Swarm update that changes those may need a toolbox update.

## License

MIT
