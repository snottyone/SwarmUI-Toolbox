"""The Toolbox's own H3 nodes: a clip that goes on where the one before ends, and one film out of several clips.
Everything else of a clip (text, pictures, sampling) is done by ComfyUI's and SwarmUI's own nodes."""

import struct
import time

import comfy.model_management
import comfy.nested_tensor
import comfy.utils
import torch
from server import BinaryEventTypes, PromptServer

from . import film, timeline

FINISHED_VIDEO = 12346  # SwarmUI: a "progress" of this size says that a finished video comes next
MP4 = 5                 # SwarmUI's number for the format


def streams(latent):
    """Picture and sound of an H3 latent."""
    samples = latent["samples"]
    parts = samples.unbind() if getattr(samples, "is_nested", False) else ()
    if len(parts) != 2 or parts[0].ndim != 5 or parts[1].ndim != 4:
        raise ValueError("Toolbox H3: this is not a MiniMax H3 latent with picture and sound")
    return parts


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


class ToolboxH3Film:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "clips": ("TOOLBOX_H3_CLIPS",),
            "vae": ("VAE",),
            "audio_vae": ("VAE",),
            "crf": ("INT", {"default": 19, "min": 0, "max": 40, "tooltip": "Quality of the mp4: lower is better and bigger. SwarmUI uses 19."}),
        }}

    CATEGORY = "Toolbox/H3"
    RETURN_TYPES = ()
    FUNCTION = "film"
    OUTPUT_NODE = True
    DESCRIPTION = "Joins the clips and hands the film to SwarmUI, which saves it like every other video."

    def film(self, clips, vae, audio_vae, crf):
        places, total = timeline.plan(clips)
        rate = getattr(audio_vae, "audio_sample_rate_output", getattr(audio_vae, "audio_sample_rate", timeline.RATE))
        if rate != timeline.RATE:
            raise ValueError(f"Toolbox H3: the audio VAE makes {rate} samples per second, H3's makes {timeline.RATE}")
        sound = None
        for clip, place in zip(clips, places):
            wave = audio_vae.decode(clip["audio"]).movedim(-1, 1)[0].float().cpu()
            if sound is None:
                sound = torch.zeros(wave.shape[0], timeline.sample_at(total))
            timeline.add_sound(sound, wave, place)
        # ComfyUI turns loud sound down by this rule, but clip by clip. One factor for the whole film keeps the clips' levels together.
        sound /= max(1.0, float(sound.std()) * 5)

        def load(i):
            images = vae.decode(clips[i]["video"])
            images = images.reshape(-1, *images.shape[-3:])
            if images.shape[0] != clips[i]["frames"]:
                raise ValueError(f"Toolbox H3: clip {i + 1} came out with {images.shape[0]} frames instead of {clips[i]['frames']}")
            return images

        progress = comfy.utils.ProgressBar(total)

        def step():
            comfy.model_management.throw_exception_if_processing_interrupted()
            progress.update(1)

        data = film.encode(timeline.pictures(places, load), sound, crf, step)
        server = PromptServer.instance
        server.send_sync("progress", {"value": FINISHED_VIDEO, "max": FINISHED_VIDEO}, sid=server.client_id)
        server.send_sync(BinaryEventTypes.PREVIEW_IMAGE, struct.pack(">I", MP4) + data, sid=server.client_id)
        return {}

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        return time.time()  # the film goes straight to SwarmUI: skipped as "nothing changed", a second run would bring no film


NODE_CLASS_MAPPINGS = {"ToolboxH3Continue": ToolboxH3Continue, "ToolboxH3Clip": ToolboxH3Clip, "ToolboxH3Film": ToolboxH3Film}
NODE_DISPLAY_NAME_MAPPINGS = {
    "ToolboxH3Continue": "Toolbox H3: continue a clip",
    "ToolboxH3Clip": "Toolbox H3: add a clip",
    "ToolboxH3Film": "Toolbox H3: film"
}
