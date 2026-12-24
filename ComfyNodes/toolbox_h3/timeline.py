"""Where H3 clips meet: frame and sample arithmetic only, no ComfyUI in here (so it can be tested without it).

H3's own grid (ComfyUI's comfy/ldm/minimax): a clip has 17n + 5 frames at 24 per second, five latent steps stand for 1 + 4 + 4 + 4 + 4
frames, the sound has 40 latent steps per second of 800 samples each (32000 per second).

A 'continue' clip begins with the last frames of the clip before, locked while H3 works. Both clips therefore hold the same moment, and
the film changes over in the middle of it, where neither is at its edge: no first frame, no fade of H3's own at the change."""

import math
import torch

FPS = 24
STEPS_PER_SECOND = 40
SAMPLES_PER_STEP = 800
RATE = STEPS_PER_SECOND * SAMPLES_PER_STEP

SPLICE_FADE = 0.010  # seconds, both sides hold the same sound there
EDGE_FADE = 0.005    # seconds, at a cut and at the ends of the film


def frames_of(video_steps):
    """Frames that a clip's latent steps stand for."""
    if video_steps < 2 or video_steps % 5 != 2:
        raise ValueError(f"Toolbox H3: {video_steps} latent steps are not a whole H3 clip")
    return (video_steps - 2) // 5 * 17 + 5


def video_steps_of(frames):
    """Latent steps of a piece of 17n + 5 frames."""
    if frames < 5 or frames % 17 != 5:
        raise ValueError(f"Toolbox H3: {frames} frames are not on H3's grid (5, 22, 39, ... 17n + 5)")
    return (frames - 5) // 17 * 5 + 2


def sound_step(frame):
    """The sound step nearest to a frame."""
    return math.floor(frame * STEPS_PER_SECOND / FPS + 0.5)


def sample_at(frame):
    """The sound sample at a frame."""
    return math.floor(frame * RATE / FPS + 0.5)


def locked_steps(previous_frames, lock):
    """What a continue takes over: (first video step, video steps, first sound step, sound steps) in the clip before."""
    if previous_frames < lock:
        raise ValueError(f"Toolbox H3: the clip before has {previous_frames} frames, the next one takes over {lock}")
    steps = video_steps_of(lock)
    return video_steps_of(previous_frames) - steps, steps, sound_step(previous_frames - lock), sound_step(lock)


def sound_freedom(steps, lock):
    """How free H3 is in each sound step a continue takes over: 0 = locked, 1 = all new. Locked a little past the middle of the locked
    frames, where the film changes over; from there it rises evenly. H3 carries the picture on across a hard edge, but not the sound: all
    three first films (2026-12-24) had a jump or a small thump exactly where the sound's lock ended, wherever that was."""
    firm = sound_step(lock // 2) + 4
    return ((torch.arange(steps, dtype=torch.float32) - firm + 1) / (sound_step(lock) - firm + 1)).clamp(0, 1)


def plan(clips):
    """clips: [{"frames": n, "join": "cut" | "continue" | "crossfade", "overlap": n}], join = how the clip follows the one before.
    Returns (places, film frames). A place says where the clip's own frame 0 and sample 0 lie in the film, and where it comes in and goes:
    fade_in / fade_out = (first frame, frames) of the picture, sound_in / sound_out = (first sample, samples, 'same' or 'other')."""
    if not clips:
        raise ValueError("Toolbox H3: no clips")
    edge, splice = round(EDGE_FADE * RATE), round(SPLICE_FADE * RATE)
    places = [{"frame": 0, "sample": 0, "fade_in": (0, 0), "sound_in": (0, edge, "same")}]
    for i in range(1, len(clips)):
        frames, join, overlap = clips[i]["frames"], clips[i]["join"], clips[i]["overlap"]
        before, last = clips[i - 1]["frames"], places[-1]
        end = last["frame"] + before
        if join == "continue":
            video_steps_of(overlap)  # checks it; the clip before can be a finished video of any length
            if before < overlap:
                raise ValueError(f"Toolbox H3: clip {i} has {before} frames, the next one takes over {overlap}")
            if frames <= overlap:
                raise ValueError(f"Toolbox H3: clip {i + 1} has nothing new after the {overlap} frames it takes over")
            frame = end - overlap
            sample = last["sample"] + sound_step(before - overlap) * SAMPLES_PER_STEP
            fade_out = fade_in = (frame + overlap // 2, 0)
            sound_out = sound_in = (sample + sample_at(overlap // 2) - splice // 2, splice, "same")
        elif join == "cut":
            frame, sample = end, sample_at(end)
            fade_out = fade_in = (end, 0)
            sound_out, sound_in = (sample - edge, edge, "same"), (sample, edge, "same")
        elif join == "crossfade":
            if not 0 < overlap < min(frames, before):
                raise ValueError(f"Toolbox H3: a crossfade of {overlap} frames does not fit between clips of {before} and {frames}")
            frame = end - overlap
            sample = sample_at(frame)
            fade_out = fade_in = (frame, overlap)
            sound_out = sound_in = (sample, sample_at(end) - sample, "other")
        else:
            raise ValueError(f"Toolbox H3: unknown join '{join}'")
        if fade_out[0] < sum(last["fade_in"]):
            raise ValueError(f"Toolbox H3: clip {i} is too short for the joins on both sides")
        last["fade_out"], last["sound_out"] = fade_out, sound_out
        places.append({"frame": frame, "sample": sample, "fade_in": fade_in, "sound_in": sound_in})
    total = places[-1]["frame"] + clips[-1]["frames"]
    places[-1]["fade_out"] = (total, 0)
    places[-1]["sound_out"] = (sample_at(total) - edge, edge, "same")
    return places, total


def ramp(length, kind):
    """0 to 1. 'same' = both sides hold the same sound, their sum stays 1; 'other' = different sounds, their power stays 1."""
    steps = (torch.arange(length, dtype=torch.float32) + 0.5) / max(1, length)
    return steps if kind == "same" else torch.sin(steps * math.pi / 2)


def add_sound(film, wave, place):
    """Adds a clip's sound [channels, samples] into the film's."""
    first, fade_in, kind_in = place["sound_in"]
    last, fade_out, kind_out = place["sound_out"]
    last = min(film.shape[-1], last + fade_out)
    piece = wave[:, first - place["sample"]:last - place["sample"]].clone()
    if piece.shape[-1] < last - first:  # H3's sound may end a third of a step before its picture
        piece = torch.nn.functional.pad(piece, (0, last - first - piece.shape[-1]))
    if fade_in:
        piece[:, :fade_in] *= ramp(fade_in, kind_in)
    if fade_out:
        piece[:, piece.shape[-1] - fade_out:] *= ramp(fade_out, kind_out).flip(0)
    film[:, first:last] += piece


def pictures(places, load):
    """The film's frames in order, piece by piece: load(i) gives clip i's frames [frames, height, width, colours], 0 to 1. Only one clip
    and the frames of an open crossfade are in memory."""
    held = None
    for i, place in enumerate(places):
        images = load(i)
        offset = place["frame"]
        first, fade_in = place["fade_in"]
        last, fade_out = place["fade_out"]
        if fade_in:
            fresh = images[first - offset:first - offset + fade_in]
            weight = ramp(fade_in, "same").view(-1, 1, 1, 1).to(fresh)
            yield held.to(fresh) * (1 - weight) + fresh * weight
        yield images[first + fade_in - offset:last - offset]
        held = images[last - offset:last - offset + fade_out].clone() if fade_out else None
