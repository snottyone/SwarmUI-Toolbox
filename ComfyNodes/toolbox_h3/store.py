"""Kept clips: one folder per version of a clip, made by the MoviePanel's server side (VSPanelClips.cs) with an info.json in it.
started = its run has begun, clip.safetensors = picture and sound as H3 made them, clip.mp4 and still.jpg = to look at."""

import os
import re
import shutil

import av
import safetensors.torch

ROOT = "Toolbox_MovieClips"


def place(folder):
    """The folder, but only one the MoviePanel has made: a workflow from elsewhere must not write or read anywhere else."""
    folder = os.path.realpath(folder)
    if ROOT not in folder.replace("\\", "/").split("/") or not os.path.isfile(os.path.join(folder, "info.json")):
        raise ValueError(f"Toolbox H3: {folder} is not a clip folder of the MoviePanel (or it was deleted)")
    return folder


def write(path, data):
    """Through a .tmp file: a file that is there is always whole."""
    with open(path + ".tmp", "wb") as f:
        f.write(data)
    os.replace(path + ".tmp", path)


def begin(folder):
    write(os.path.join(place(folder), "started"), b"")


def save(folder, video, audio):
    parts = {"video": video.detach().cpu().contiguous().clone(), "audio": audio.detach().cpu().contiguous().clone()}
    write(os.path.join(place(folder), "clip.safetensors"), safetensors.torch.save(parts))


def load(folder):
    path = os.path.join(place(folder), "clip.safetensors")
    if not os.path.isfile(path):
        raise ValueError(f"Toolbox H3: the clip in {folder} was not finished")
    with open(path, "rb") as f:
        parts = safetensors.torch.load(f.read())  # not load_file: that keeps the file open, and Windows would refuse to delete the clip
    return parts["video"], parts["audio"]


def save_video(folder, data, still):
    """still = [height, width, 3] bytes. The mp4 comes last: it says that the clip is done."""
    folder = place(folder)
    save_still(folder, still)
    write(os.path.join(folder, "clip.mp4"), data)


def save_still(folder, still):
    small = av.VideoFrame.from_ndarray(still, format="rgb24").to_image()
    small.thumbnail((480, 480))
    small.convert("RGB").save(os.path.join(folder, "still.jpg"), quality=88)


def save_preview(folder, name, data):
    """The joined film for the panel's Play film: film_<key>.mp4 in a clip folder. The ones from other ticks and joins go."""
    folder = place(folder)
    if not re.fullmatch(r"film_[a-z0-9]+\.mp4", name):
        raise ValueError(f"Toolbox H3: '{name}' is not a name for the film's preview")
    for old in os.listdir(folder):
        if re.fullmatch(r"film_[a-z0-9]+\.mp4(\.tmp)?", old) and old != name:
            os.remove(os.path.join(folder, old))
    write(os.path.join(folder, name), data)


def copy_video(folder, path, still):
    """A finished video as the clip: a copy, the file itself stays as it is."""
    folder = place(folder)
    save_still(folder, still)
    target = os.path.join(folder, "clip.mp4")
    shutil.copyfile(path, target + ".tmp")
    os.replace(target + ".tmp", target)


def video(folder):
    path = os.path.join(place(folder), "clip.mp4")
    if not os.path.isfile(path):
        raise ValueError(f"Toolbox H3: there is no video in {folder}")
    return path
