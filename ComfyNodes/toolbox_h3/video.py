"""A finished video as a clip (owner 2026-12-24: "also i could use the already done ones as clip0 / the FINISHED ones"). Its pictures and sound
are used as they are; H3's own form of its end is only made for a clip that continues it."""

import collections
import itertools
import os

import av
import numpy
import torch

from . import timeline

EARLY = 0.002  # seconds: some files round their times to whole milliseconds


def times(container):
    """When the first frame comes, and how many frames the video has at the film's 24 per second."""
    stream = container.streams.video[0]
    packets = [(p.pts, p.duration or 0) for p in container.demux(stream) if p.pts is not None]
    if not packets:
        raise ValueError(f"Toolbox H3: {container.name} has no pictures")
    packets.sort()
    first, (last, length) = packets[0][0], packets[-1]
    if not length:
        length = (last - first) / max(1, len(packets) - 1)
    return float(first * stream.time_base), max(1, round(float((last + length - first) * stream.time_base) * timeline.FPS))


def look(path):
    """What the MoviePanel has to know about a video before it becomes a clip."""
    if not path.lower().endswith(".mp4"):
        raise ValueError(f"{path} is not an mp4")
    if not os.path.isfile(path):
        raise ValueError(f"{path}: file not found (from this Swarm's PC)")
    with av.open(path) as container:
        if not container.streams.video:
            raise ValueError(f"{path} has no pictures")
        codec, rate = container.streams.video[0].codec_context, container.streams.video[0].average_rate
        facts = {"width": codec.width, "height": codec.height, "fps": round(float(rate), 3) if rate else 0,
                 "sound": bool(container.streams.audio), "comment": container.metadata.get("comment", "")}
        facts["frames"] = times(container)[1]
    return facts


def frames(path):
    """The video's frames at 24 per second, as bytes [height, width, 3]: at every moment the one that is on screen then."""
    with av.open(path) as container:
        start, total = times(container)
    with av.open(path) as container:
        count, held = 0, None
        for frame in container.decode(container.streams.video[0]):
            while held is not None and count < total and count / timeline.FPS + EARLY < frame.time - start:
                yield held
                count += 1
            held = frame.to_ndarray(format="rgb24")
        while held is not None and count < total:
            yield held
            count += 1


def middle(path):
    """One frame to look at."""
    with av.open(path) as container:
        half = times(container)[1] // 2
    for i, image in enumerate(frames(path)):
        if i == half:
            return image
    raise ValueError(f"{path} could not be read to its middle")


def to_images(arrays):
    """[frames, height, width, 3], 0 to 1. Half precision: a finished film is long, and its 256 steps fit."""
    out = torch.empty((len(arrays), *arrays[0].shape), dtype=torch.float16)
    for i, array in enumerate(arrays):
        out[i] = torch.from_numpy(array).float() / 255
    return out


def part(path, first, count):
    """The frames of the part that the clip uses."""
    images = list(itertools.islice(frames(path), first, first + count))
    if len(images) != count:
        raise ValueError(f"Toolbox H3: the video ends before frame {first + count}")
    return images


def pictures(path, first, count):
    return to_images(part(path, first, count))


def sound(path, first, count):
    """The sound of a part, [2, samples] at H3's rate."""
    begin = timeline.sample_at(first)
    return whole_sound(path)[:, begin:begin + timeline.sample_at(count)]


def whole_sound(path):
    """[2, samples] at H3's rate; sample 0 belongs to the first frame. As long as the picture, silence where the file has none."""
    with av.open(path) as container:
        start, total = times(container)
    out = torch.zeros(2, timeline.sample_at(total))
    with av.open(path) as container:
        if not container.streams.audio:
            return out
        resampler, parts, begin = av.AudioResampler(format="fltp", layout="stereo", rate=timeline.RATE), [], None
        for frame in container.decode(container.streams.audio[0]):
            if begin is None:
                begin = frame.time or 0.0
            parts.extend(f.to_ndarray() for f in resampler.resample(frame))
        parts.extend(f.to_ndarray() for f in resampler.resample(None))
    if not parts:
        return out
    wave = torch.from_numpy(numpy.concatenate(parts, axis=1))
    at = round((begin - start) * timeline.RATE)
    wave, at = wave[:, max(0, -at):], max(0, at)
    length = max(0, min(wave.shape[1], out.shape[1] - at))
    out[:, at:at + length] = wave[:, :length]
    return out


def tail(path, first, total, count):
    """The last frames of a part as pictures, and their sound with up to one second before it: (images, wave, sound steps of that lead)."""
    last = collections.deque(itertools.islice(frames(path), first, first + total), maxlen=count)
    if len(last) < count or total < count:
        raise ValueError(f"Toolbox H3: the video has {total} frames, the next clip takes over {count}")
    # the same steps that the film counts with (timeline.plan)
    step = timeline.sound_step(total - count)
    lead = min(step, timeline.STEPS_PER_SECOND)
    begin, need = (step - lead) * timeline.SAMPLES_PER_STEP, (lead + timeline.sound_step(count)) * timeline.SAMPLES_PER_STEP
    wave = sound(path, first, total)[:, begin:begin + need]
    return to_images(list(last)), torch.nn.functional.pad(wave, (0, need - wave.shape[1])), lead
