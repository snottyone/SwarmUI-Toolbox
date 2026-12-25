"""The Toolbox's own H3 nodes: a clip that goes on where the one before ends, and one film out of several clips.
Everything else of a clip (text, pictures, sampling) is done by ComfyUI's and SwarmUI's own nodes."""

import asyncio
import struct
import time

import comfy.model_management
import comfy.nested_tensor
import comfy.utils
import torch
from aiohttp import web
from server import BinaryEventTypes, PromptServer

from . import film, store, timeline, video as finished

FINISHED_VIDEO = 12346  # SwarmUI: a "progress" of this size says that a finished video comes next
MP4 = 5                 # SwarmUI's number for the format


def streams(latent):
    """Picture and sound of an H3 latent."""
    samples = latent["samples"]
    parts = samples.unbind() if getattr(samples, "is_nested", False) else ()
    if len(parts) != 2 or parts[0].ndim != 5 or parts[1].ndim != 4:
        raise ValueError("Toolbox H3: this is not a MiniMax H3 latent with picture and sound")
    return parts


def film_sound(clips, places, total, audio_vae):
    """The film's sound [channels, samples] from the clips' latents."""
    rate = getattr(audio_vae, "audio_sample_rate_output", getattr(audio_vae, "audio_sample_rate", timeline.RATE))
    if rate != timeline.RATE:
        raise ValueError(f"Toolbox H3: the audio VAE makes {rate} samples per second, H3's makes {timeline.RATE}")
    sound = None
    for clip, place in zip(clips, places):
        wave = finished.sound(clip["file"], clip["first"], clip["frames"]) if "file" in clip else audio_vae.decode(clip["audio"]).movedim(-1, 1)[0].float().cpu()
        if sound is None:
            sound = torch.zeros(wave.shape[0], timeline.sample_at(total))
        timeline.add_sound(sound, wave, place)
    # ComfyUI turns loud sound down by this rule, but clip by clip. One factor for the whole film keeps the clips' levels together.
    return sound / max(1.0, float(sound.std()) * 5)


def make_video(clips, vae, audio_vae, crf, seen=None, with_sound=True):
    """The mp4 of these clips as bytes. seen(i, images) gets every clip's frames. with_sound off = no sound track in the file."""
    places, total = timeline.plan(clips)
    sound = film_sound(clips, places, total, audio_vae) if with_sound else None
    progress = comfy.utils.ProgressBar(total)

    def load(i):
        if "file" in clips[i]:
            images = finished.pictures(clips[i]["file"], clips[i]["first"], clips[i]["frames"])
        else:
            images = vae.decode(clips[i]["video"])
            images = images.reshape(-1, *images.shape[-3:])
        if images.shape[0] != clips[i]["frames"]:
            raise ValueError(f"Toolbox H3: clip {i + 1} came out with {images.shape[0]} frames instead of {clips[i]['frames']}")
        if seen:
            seen(i, images)
        # SwarmUI gives the result's tile the shape of the last picture it showed there. A join has no sampler, so without this picture
        # the film kept the shape of the model's thumbnail (owner 2026-12-25: "why do the previews not match in size", "this is YOUR doing").
        progress.update_absolute(progress.current, total, film.preview(images))
        return images

    def step():
        comfy.model_management.throw_exception_if_processing_interrupted()
        progress.update(1)

    return film.encode(timeline.pictures(places, load), sound, crf, step)


def send_video(data):
    """Hands a finished video to SwarmUI, the way SwarmUI's own nodes do."""
    server = PromptServer.instance
    server.send_sync("progress", {"value": FINISHED_VIDEO, "max": FINISHED_VIDEO}, sid=server.client_id)
    server.send_sync(BinaryEventTypes.PREVIEW_IMAGE, struct.pack(">I", MP4) + data, sid=server.client_id)


class ToolboxH3Begin:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"folder": ("STRING", {"default": ""})}}

    CATEGORY = "Toolbox/H3"
    RETURN_TYPES = ()
    FUNCTION = "begin"
    OUTPUT_NODE = True  # ComfyUI runs those first, before it loads a model: the time under the clip is the whole time
    DESCRIPTION = "Notes in the clip's folder that its run has started."

    def begin(self, folder):
        store.begin(folder)
        return {}


class ToolboxH3Load:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"folder": ("STRING", {"default": ""})}}

    CATEGORY = "Toolbox/H3"
    RETURN_TYPES = ("LATENT",)
    FUNCTION = "load"
    DESCRIPTION = "A clip kept by 'Toolbox H3: keep a clip'."

    def load(self, folder):
        return ({"samples": comfy.nested_tensor.NestedTensor(store.load(folder))},)


class ToolboxH3Keep:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "latent": ("LATENT",),
            "vae": ("VAE",),
            "audio_vae": ("VAE",),
            "folder": ("STRING", {"default": ""}),
            "crf": ("INT", {"default": 19, "min": 0, "max": 40}),
        }}

    CATEGORY = "Toolbox/H3"
    RETURN_TYPES = ()
    FUNCTION = "keep"
    OUTPUT_NODE = True
    DESCRIPTION = "Keeps a finished clip in its folder (exactly as H3 made it, for the film and for clips that continue it, and as a video to look at) and shows it in SwarmUI."

    def keep(self, latent, vae, audio_vae, folder, crf):
        video, audio = streams(latent)
        store.save(folder, video, audio)  # first: if the video fails, the clip is not lost
        clip = {"video": video, "audio": audio, "frames": timeline.frames_of(video.shape[2]), "join": "cut", "overlap": 0}
        still = []

        def seen(i, images):
            still.append((images[images.shape[0] // 2, ..., :3].clamp(0, 1) * 255).round().to(torch.uint8).cpu().numpy())

        data = make_video([clip], vae, audio_vae, crf, seen)
        store.save_video(folder, data, still[0])
        send_video(data)
        return {}


class ToolboxH3Continue:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "latent": ("LATENT", {"tooltip": "The empty latent of the new clip, long enough for the frames taken over plus the new ones."}),
            "previous": ("LATENT", {"tooltip": "The finished clip before it."}),
            "frames": ("INT", {"default": 39, "min": 39, "max": 243, "step": 51, "tooltip": "How many of its last frames are taken over and locked. The lock on their sound fades out over the second half."}),
        }}

    CATEGORY = "Toolbox/H3"
    RETURN_TYPES = ("LATENT",)
    FUNCTION = "lock"
    DESCRIPTION = "The new clip begins with the end of the clip before, picture and sound, and H3 cannot change that part (the lock on the sound fades out over its second half)."

    def lock(self, latent, previous, frames):
        video, audio = (part.clone() for part in streams(latent))
        old_video, old_audio = streams(previous)
        if video.shape[3:] != old_video.shape[3:]:
            raise ValueError(f"Toolbox H3: the clips differ in size ({old_video.shape[4] * 16} x {old_video.shape[3] * 16} and "
                             f"{video.shape[4] * 16} x {video.shape[3] * 16})")
        if timeline.frames_of(video.shape[2]) <= frames:
            raise ValueError(f"Toolbox H3: the new clip has nothing new after the {frames} frames it takes over")
        v_from, v_steps, a_from, a_steps = timeline.locked_steps(timeline.frames_of(old_video.shape[2]), frames)
        old_sound = old_audio[..., a_from:a_from + a_steps]
        a_steps = old_sound.shape[-1]  # the sound's length is rounded: its last step may be missing
        video[:, :, :v_steps] = old_video[:, :, v_from:].to(video)
        audio[..., :a_steps] = old_sound.to(audio)
        video_mask, audio_mask = torch.ones_like(video[:, :1]), torch.ones_like(audio[:, :1])
        video_mask[:, :, :v_steps] = 0
        audio_mask[..., :a_steps] = timeline.sound_freedom(a_steps, frames).to(audio_mask)
        nested = comfy.nested_tensor.NestedTensor
        return ({**latent, "samples": nested((video, audio)), "noise_mask": nested((video_mask, audio_mask))},)


class ToolboxH3NewSound:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "latent": ("LATENT", {"tooltip": "The empty latent of the clip, as it was made: same size and length."}),
            "kept": ("LATENT", {"tooltip": "The finished clip whose picture stays."}),
            "lock": ("INT", {"default": 0, "min": 0, "max": 243, "tooltip": "For a clip that continues another: the frames it took over. Their sound stays locked as it was when the clip was made. 0 = all of the sound is new."}),
        }}

    CATEGORY = "Toolbox/H3"
    RETURN_TYPES = ("LATENT",)
    FUNCTION = "lock"
    DESCRIPTION = "Only the sound of a finished clip is made again: H3 gets its picture and cannot change it."

    def lock(self, latent, kept, lock):
        video, audio = (part.clone() for part in streams(latent))
        old_video, old_audio = streams(kept)
        if video.shape != old_video.shape:
            raise ValueError(f"Toolbox H3: the kept clip has {timeline.frames_of(old_video.shape[2])} frames in {old_video.shape[4] * 16} x "
                             f"{old_video.shape[3] * 16}, the new sound was asked for {timeline.frames_of(video.shape[2])} frames in "
                             f"{video.shape[4] * 16} x {video.shape[3] * 16}")
        video = old_video.to(video).clone()
        video_mask, audio_mask = torch.zeros_like(video[:, :1]), torch.ones_like(audio[:, :1])
        if lock:
            a_steps = min(timeline.sound_step(lock), old_audio.shape[-1], audio.shape[-1])
            audio[..., :a_steps] = old_audio[..., :a_steps].to(audio)
            audio_mask[..., :a_steps] = timeline.sound_freedom(a_steps, lock).to(audio_mask)
        nested = comfy.nested_tensor.NestedTensor
        return ({**latent, "samples": nested((video, audio)), "noise_mask": nested((video_mask, audio_mask))},)


class ToolboxH3Clip:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "latent": ("LATENT",),
                "join": (["cut", "continue", "crossfade"], {"tooltip": "How this clip follows the one before. Not used for the first clip."}),
                "overlap": ("INT", {"default": 39, "min": 0, "max": 243, "tooltip": "continue: the frames taken over. crossfade: its length in frames. cut: not used."}),
            },
            "optional": {"before": ("TOOLBOX_H3_CLIPS",)},
        }

    CATEGORY = "Toolbox/H3"
    RETURN_TYPES = ("TOOLBOX_H3_CLIPS",)
    FUNCTION = "add"
    DESCRIPTION = "Adds a clip to the list for the film."

    def add(self, latent, join, overlap, before=None):
        video, audio = streams(latent)
        clip = {"video": video, "audio": audio, "frames": timeline.frames_of(video.shape[2]), "join": join, "overlap": overlap}
        return ([*(before or []), clip],)


class ToolboxH3Video:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "folder": ("STRING", {"default": ""}),
                "first": ("INT", {"default": 0, "min": 0, "max": 1000000, "tooltip": "The first frame that is used, counted from 0 at 24 per second."}),
                "count": ("INT", {"default": 24, "min": 1, "max": 1000000, "tooltip": "How many frames are used."}),
                "join": (["cut", "crossfade"], {"tooltip": "How it follows the clip before. Not used for the first clip. A finished video cannot continue another clip."}),
                "overlap": ("INT", {"default": 0, "min": 0, "max": 243, "tooltip": "crossfade: its length in frames. cut: not used."}),
            },
            "optional": {"before": ("TOOLBOX_H3_CLIPS",)},
        }

    CATEGORY = "Toolbox/H3"
    RETURN_TYPES = ("TOOLBOX_H3_CLIPS",)
    FUNCTION = "add"
    DESCRIPTION = "Adds a finished video that the MoviePanel took as a clip to the list for the film, with its own pictures and sound."

    def add(self, folder, first, count, join, overlap, before=None):
        clip = {"file": store.video(folder), "first": first, "frames": count, "join": join, "overlap": overlap}
        return ([*(before or []), clip],)


class ToolboxH3VideoEnd:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "vae": ("VAE",),
            "audio_vae": ("VAE",),
            "folder": ("STRING", {"default": ""}),
            "first": ("INT", {"default": 0, "min": 0, "max": 1000000, "tooltip": "The first frame that is used, counted from 0 at 24 per second."}),
            "count": ("INT", {"default": 24, "min": 1, "max": 1000000, "tooltip": "How many frames are used."}),
            "frames": ("INT", {"default": 39, "min": 39, "max": 243, "step": 51, "tooltip": "As many as the next clip takes over."}),
        }}

    CATEGORY = "Toolbox/H3"
    RETURN_TYPES = ("LATENT",)
    FUNCTION = "encode"
    DESCRIPTION = "The last frames of a finished video and their sound in H3's own form, for a clip that continues it."

    def encode(self, vae, audio_vae, folder, first, count, frames):
        images, wave, lead = finished.tail(store.video(folder), first, count, frames)
        if images.shape[1] % 32 or images.shape[2] % 32:
            raise ValueError(f"Toolbox H3: the video is {images.shape[2]} x {images.shape[1]}, H3 can only continue sizes in steps of 32")
        video = vae.encode(images.float())
        audio = audio_vae.encode(wave[None].movedim(1, -1))[..., lead:]
        if video.shape[2] != timeline.video_steps_of(frames) or audio.shape[-1] != timeline.sound_step(frames):
            raise ValueError(f"Toolbox H3: the end of the video became {video.shape[2]} and {audio.shape[-1]} steps instead of "
                             f"{timeline.video_steps_of(frames)} and {timeline.sound_step(frames)}")
        return ({"samples": comfy.nested_tensor.NestedTensor((video, audio))},)


class ToolboxH3Film:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "clips": ("TOOLBOX_H3_CLIPS",),
            "vae": ("VAE",),
            "audio_vae": ("VAE",),
            "crf": ("INT", {"default": 19, "min": 0, "max": 40, "tooltip": "Quality of the mp4: lower is better and bigger. SwarmUI uses 19."}),
        }, "optional": {
            "sound": ("BOOLEAN", {"default": True, "tooltip": "Off: the film is saved without a sound track."}),
            "preview_folder": ("STRING", {"default": "", "tooltip": "A clip folder of the MoviePanel: the film is also kept there as preview_name, for the panel's Play film."}),
            "preview_name": ("STRING", {"default": ""}),
        }}

    CATEGORY = "Toolbox/H3"
    RETURN_TYPES = ()
    FUNCTION = "film"
    OUTPUT_NODE = True
    DESCRIPTION = "Joins the clips and hands the film to SwarmUI, which saves it like every other video."

    def film(self, clips, vae, audio_vae, crf, sound=True, preview_folder="", preview_name=""):
        data = make_video(clips, vae, audio_vae, crf, with_sound=sound)
        if preview_folder:
            store.save_preview(preview_folder, preview_name, data)
        send_video(data)
        return {}

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        return time.time()  # the film goes straight to SwarmUI: skipped as "nothing changed", a second run would bring no film


NODE_CLASS_MAPPINGS = {"ToolboxH3Begin": ToolboxH3Begin, "ToolboxH3Load": ToolboxH3Load, "ToolboxH3Keep": ToolboxH3Keep,
                       "ToolboxH3Continue": ToolboxH3Continue, "ToolboxH3NewSound": ToolboxH3NewSound, "ToolboxH3Clip": ToolboxH3Clip, "ToolboxH3Video": ToolboxH3Video,
                       "ToolboxH3VideoEnd": ToolboxH3VideoEnd, "ToolboxH3Film": ToolboxH3Film}
NODE_DISPLAY_NAME_MAPPINGS = {
    "ToolboxH3Begin": "Toolbox H3: begin a clip",
    "ToolboxH3Load": "Toolbox H3: load a kept clip",
    "ToolboxH3Keep": "Toolbox H3: keep a clip",
    "ToolboxH3Continue": "Toolbox H3: continue a clip",
    "ToolboxH3NewSound": "Toolbox H3: new sound for a kept clip",
    "ToolboxH3Clip": "Toolbox H3: add a clip",
    "ToolboxH3Video": "Toolbox H3: add a finished video",
    "ToolboxH3VideoEnd": "Toolbox H3: the end of a finished video",
    "ToolboxH3Film": "Toolbox H3: film"
}


def answer(work):
    """A call of the MoviePanel. What goes wrong goes back to it as text and is shown there."""
    async def call(request):
        try:
            data = await request.json()
            return web.json_response(await asyncio.get_running_loop().run_in_executor(None, work, data))
        except Exception as e:
            return web.json_response({"error": f"{e}" or type(e).__name__})
    return call


def take(data):
    """Copies a finished video into the folder of a new version."""
    finished.look(data["path"])
    store.copy_video(data["folder"], data["path"], finished.middle(data["path"]))
    return {"taken": True}


PromptServer.instance.routes.post("/toolbox_h3/look")(answer(lambda data: finished.look(data["path"])))
PromptServer.instance.routes.post("/toolbox_h3/take")(answer(take))
