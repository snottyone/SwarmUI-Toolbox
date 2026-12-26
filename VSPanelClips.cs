using FreneticUtilities.FreneticToolkit;
using Newtonsoft.Json.Linq;
using SwarmUI.Accounts;
using SwarmUI.Core;
using SwarmUI.Utils;
using SwarmUI.WebAPI;
using System.IO;
using System.Text.RegularExpressions;

namespace ToolboxExtension;

/// <summary>MoviePanel: every clip is kept, in as many versions as it was made (owner 2026-12-24: "redoing clips is the way forward, given the
/// things that can go wrong without it being user's 'fault'"). Data/Toolbox_MovieClips/film/clip/v001, v002, ... - outside Swarm's output and
/// history. info.json is written here, the clip itself by the ComfyUI nodes (ComfyNodes/toolbox_h3/store.py). Nothing is deleted by itself.</summary>
public static class VSPanelClips
{
    /// <summary>Where the clips are kept. The last part is checked by the nodes.</summary>
    public static string Root => Path.GetFullPath(Utilities.CombinePathWithAbsolute(Program.DataDir, "Toolbox_MovieClips"));

    /// <summary>The files a version can have, info.json last: without it the nodes no longer take the folder.</summary>
    public static readonly string[] Files = ["clip.mp4", "still.jpg", "clip.safetensors", "started", "clip.mp4.tmp", "clip.safetensors.tmp", "started.tmp", "info.json", "end.jpg", "end.jpg.tmp"];

    /// <summary>A film's or clip's own name, made by the panel.</summary>
    public static readonly Regex Name = new("^[a-z0-9-]{1,60}$", RegexOptions.Compiled);

    /// <summary>A version's name.</summary>
    public static readonly Regex Version = new("^v[0-9]{3,6}$", RegexOptions.Compiled);

    /// <summary>Only one new version folder at a time.</summary>
    public static readonly LockObject NewLock = new();

    /// <summary>Registers the API calls.</summary>
    public static void Register()
    {
        API.RegisterAPICall(VSPanelClipNew, true, Toolbox.PermUse);
        API.RegisterAPICall(VSPanelClipList, false, Toolbox.PermUse);
        API.RegisterAPICall(VSPanelClipDelete, true, Toolbox.PermUse);
        API.RegisterAPICall(VSPanelClipFrame, true, Toolbox.PermUse);
        API.RegisterAPICall(VSPanelClipEnd, true, Toolbox.PermUse);
        API.RegisterAPICall(VSPanelFilmSearch, false, Toolbox.PermUse);
        API.RegisterAPICall(VSPanelFilmArchive, false, Toolbox.PermUse);
    }

    /// <summary>The file name of a version's last frame. It carries clip and version: a clip names its pictures by file name alone.</summary>
    public static string FrameName(string clip, string version) => $"{clip} {version} last frame.png";

    /// <summary>API route: keeps a version's last frame as a picture beside its clip (owner 2026-12-25: a cut clip went back to the start
    /// picture's pose, "i can't get it to carry on in the posiition accomplished in the frist 4 clips"). The panel reads the frame out of
    /// clip.mp4 and sends it; here it becomes a file, because a clip's reference is a picture file on this PC.</summary>
    [API.APIDescription("Writes the last frame of a kept clip version as a PNG beside it.", "\"path\": \"...\"")]
    public static async Task<JObject> VSPanelClipFrame(Session session,
        [API.APIParameter("The film's own name.")] string film,
        [API.APIParameter("The clip's own name.")] string clip,
        [API.APIParameter("The version, eg v002.")] string version,
        [API.APIParameter("The frame as a PNG data URL.")] string data)
    {
        const string head = "data:image/png;base64,";
        if (!Name.IsMatch(film ?? "") || !Name.IsMatch(clip ?? "") || !Version.IsMatch(version ?? ""))
        {
            return VSPanel.Error("not a kept clip.");
        }
        if (data is null || !data.StartsWith(head))
        {
            return VSPanel.Error("the frame did not arrive as a PNG picture.");
        }
        string folder = Path.Combine(Root, film, clip, version);
        if (!File.Exists(Path.Combine(folder, "clip.mp4")))
        {
            return VSPanel.Error($"{folder} has no finished clip.");
        }
        string path = Path.Combine(folder, FrameName(clip, version));
        try
        {
            await File.WriteAllBytesAsync(path + ".tmp", Convert.FromBase64String(data[head.Length..]));
            File.Move(path + ".tmp", path, true);
            return new JObject() { ["path"] = path };
        }
        catch (Exception ex)
        {
            return VSPanel.Error($"could not write {path}: {ex.Message}");
        }
    }

    /// <summary>API route: keeps a version's end picture, small, beside its clip (owner 2026-12-26: the clip cards "need the end pic of the
    /// clip as soon as available"). The panel reads the last frame out of clip.mp4 once and sends it; from then on the card reads this file
    /// and not the whole clip.</summary>
    [API.APIDescription("Writes the small end picture of a kept clip version as end.jpg beside it.", "\"path\": \"...\"")]
    public static async Task<JObject> VSPanelClipEnd(Session session,
        [API.APIParameter("The film's own name.")] string film,
        [API.APIParameter("The clip's own name.")] string clip,
        [API.APIParameter("The version, eg v002.")] string version,
        [API.APIParameter("The picture as a JPEG data URL.")] string data)
    {
        const string head = "data:image/jpeg;base64,";
        if (!Name.IsMatch(film ?? "") || !Name.IsMatch(clip ?? "") || !Version.IsMatch(version ?? ""))
        {
            return VSPanel.Error("not a kept clip.");
        }
        if (data is null || !data.StartsWith(head))
        {
            return VSPanel.Error("the end picture did not arrive as a JPEG picture.");
        }
        string folder = Path.Combine(Root, film, clip, version);
        if (!File.Exists(Path.Combine(folder, "clip.mp4")))
        {
            return VSPanel.Error($"{folder} has no finished clip.");
        }
        string path = Path.Combine(folder, "end.jpg");
        try
        {
            await File.WriteAllBytesAsync(path + ".tmp", Convert.FromBase64String(data[head.Length..]));
            File.Move(path + ".tmp", path, true);
            return new JObject() { ["path"] = path };
        }
        catch (Exception ex)
        {
            return VSPanel.Error($"could not write {path}: {ex.Message}");
        }
    }

    /// <summary>The panel's first day (2026-12-23): no film of the panel can be in a day folder before it.</summary>
    public static readonly DateTime FirstDay = new(2026, 12, 23);

    /// <summary>A day folder of Swarm's output, by its name.</summary>
    public static readonly Regex DayFolder = new("^[0-9]{4}-[0-9]{2}-[0-9]{2}$", RegexOptions.Compiled);

    /// <summary>API route: the films in Swarm's output that the panel made, from the day of this film's first kept clip on (owner 2026-12-26:
    /// "NO way to reconstruct for saved projects?", "a bog standard FILE search gives you the seeds from the jsons", "it makes no sense to
    /// search any day before 'the panel does clips and saves'"). A plain file search and nothing of Swarm's: Swarm's own listing was slow,
    /// wrote its database files into every folder it looked at and changed the folders' dates. Only folder names are listed, only the
    /// .swarm.json files in day folders from that day on are read, nothing is written.</summary>
    [API.APIDescription("Finds the panel's films in the output folder by their info files. Reads only, writes nothing.", "\"films\": [{ \"src\": \"...\", \"metadata\": \"...\", \"time\": 0 }], \"from\": \"2026-12-23\"")]
    public static async Task<JObject> VSPanelFilmSearch(Session session,
        [API.APIParameter("The film's own name.")] string film)
    {
        if (!Name.IsMatch(film ?? ""))
        {
            return VSPanel.Error("not a film name.");
        }
        try
        {
            string kept = Path.Combine(Root, film);
            DateTime first = DateTime.MaxValue;
            if (Directory.Exists(kept))
            {
                foreach (string clip in Directory.EnumerateFiles(kept, "clip.mp4", SearchOption.AllDirectories))
                {
                    DateTime made = File.GetLastWriteTime(clip);
                    if (made < first)
                    {
                        first = made;
                    }
                }
            }
            JArray films = [];
            if (first == DateTime.MaxValue)
            {
                return new JObject() { ["films"] = films, ["from"] = "" }; // no finished clip: no film can be made of this project
            }
            string from = (first.Date < FirstDay ? FirstDay : first.Date).ToString("yyyy-MM-dd");
            string root = Path.GetFullPath(Utilities.CombinePathWithAbsolute(Environment.CurrentDirectory, session.User.OutputDirectory));
            if (!Directory.Exists(root))
            {
                return VSPanel.Error($"Swarm's output folder {root} was not found.");
            }
            foreach (string day in Directory.EnumerateDirectories(root, "*", SearchOption.AllDirectories))
            {
                string name = Path.GetFileName(day);
                if (!DayFolder.IsMatch(name) || string.CompareOrdinal(name, from) < 0)
                {
                    continue;
                }
                foreach (string info in Directory.EnumerateFiles(day, "*.swarm.json"))
                {
                    string text = await File.ReadAllTextAsync(info);
                    if (!text.Contains("\"film_clips\"") || text.Contains("\"movie_clip\""))
                    {
                        continue;
                    }
                    string stem = info[..^".swarm.json".Length];
                    string video = new[] { ".mp4", ".webm", ".mov" }.Select(ext => stem + ext).FirstOrDefault(p => File.Exists(p));
                    if (video is null)
                    {
                        continue;
                    }
                    films.Add(new JObject()
                    {
                        ["src"] = Path.GetRelativePath(root, video).Replace('\\', '/'),
                        ["metadata"] = text,
                        ["time"] = new DateTimeOffset(File.GetLastWriteTime(video)).ToUnixTimeMilliseconds()
                    });
                }
            }
            return new JObject() { ["films"] = films, ["from"] = from };
        }
        catch (Exception ex)
        {
            return VSPanel.Error($"the films could not be looked for: {ex.Message}");
        }
    }

    /// <summary>API route: where a film of Swarm's output is in the archive (owner 2026-12-26: "monthly archiving of files on both pcs / backup of
    /// month's starred and raw, starred stays, raw goes", "the monthly backup including the transfer of any acdsee flags set is done by a
    /// script / so you have a record of where each file is now"). The archive keeps the output folder's own paths under its own root (Setup,
    /// Movie Panel, Film archive folder), so the film is at the same path there. Asks only whether the two files exist; writes nothing.</summary>
    [API.APIDescription("Says where a film of the output folder is in the archive folder. Reads only.", "\"folder\": \"...\", \"raw\": \"full path or empty\", \"starred\": \"full path or empty\"")]
    public static async Task<JObject> VSPanelFilmArchive(Session session,
        [API.APIParameter("The film's path in the output folder, as raw/2026/2026-12/2026-12-26/name.mp4.")] string path)
    {
        string root = ToolboxSettings.Get().FilmArchive ?? "";
        if (root.Length == 0)
        {
            return new JObject() { ["folder"] = "", ["raw"] = "", ["starred"] = "" };
        }
        path = (path ?? "").Replace('\\', '/').TrimStart('/');
        if (path.StartsWith("Starred/"))
        {
            path = path["Starred/".Length..];
        }
        if (path.Length == 0 || path.Split('/').Any(p => p == ".." || p == "." || p.Length == 0) || path.Contains(':'))
        {
            return VSPanel.Error($"'{path}' is not a path in the output folder.");
        }
        try
        {
            if (!Directory.Exists(root))
            {
                return VSPanel.Error($"the film archive folder {root} (Setup, Movie Panel) cannot be reached from this Swarm's PC.");
            }
            string raw = Path.Combine(root, path.Replace('/', Path.DirectorySeparatorChar));
            string starred = Path.Combine(root, "Starred", path.Replace('/', Path.DirectorySeparatorChar));
            await Task.CompletedTask;
            return new JObject() { ["folder"] = root, ["raw"] = File.Exists(raw) ? raw : "", ["starred"] = File.Exists(starred) ? starred : "" };
        }
        catch (Exception ex)
        {
            return VSPanel.Error($"the film archive folder {root} could not be looked into: {ex.Message}");
        }
    }

    /// <summary>API route: a folder for a new version of a clip.</summary>
    [API.APIDescription("Makes the folder for a new version of a clip.", "\"version\": \"v001\", \"folder\": \"...\"")]
    public static async Task<JObject> VSPanelClipNew(Session session,
        [API.APIParameter("The film's own name.")] string film,
        [API.APIParameter("The clip's own name.")] string clip,
        [API.APIParameter("What the clip is made from, as JSON text.")] string data)
    {
        if (!Name.IsMatch(film ?? "") || !Name.IsMatch(clip ?? ""))
        {
            return VSPanel.Error("not a film or clip name.");
        }
        try
        {
            JObject info = JObject.Parse(data);
            lock (NewLock)
            {
                string home = Path.Combine(Root, film, clip);
                Directory.CreateDirectory(home);
                int last = Directory.GetDirectories(home).Select(Path.GetFileName).Where(n => Version.IsMatch(n)).Select(n => int.Parse(n[1..])).DefaultIfEmpty(0).Max();
                // a deleted last version's number is not given out again: clips made from it still name it
                string counter = Path.Combine(home, "last");
                if (File.Exists(counter) && int.TryParse(File.ReadAllText(counter), out int given))
                {
                    last = Math.Max(last, given);
                }
                string version = $"v{last + 1:000}";
                File.WriteAllText(counter, $"{last + 1}");
                string folder = Path.Combine(home, version);
                Directory.CreateDirectory(folder);
                info["when"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                File.WriteAllText(Path.Combine(folder, "info.json"), info.ToString());
                return new JObject() { ["version"] = version, ["folder"] = folder };
            }
        }
        catch (Exception ex)
        {
            return VSPanel.Error($"no folder for the new clip under {Root}: {ex.Message}");
        }
    }

    /// <summary>One version for the panel: its info.json, which files are there, how long it took.</summary>
    public static JObject Describe(string folder)
    {
        FileInfo file(string name) => new(Path.Combine(folder, name));
        FileInfo started = file("started"), video = file("clip.mp4");
        JObject result = new()
        {
            ["version"] = Path.GetFileName(folder),
            ["folder"] = folder,
            ["started"] = started.Exists,
            ["kept"] = file("clip.safetensors").Exists,
            ["done"] = video.Exists,
            ["still"] = file("still.jpg").Exists,
            ["end"] = file("end.jpg").Exists
        };
        if (started.Exists && video.Exists)
        {
            result["minutes"] = Math.Round((video.LastWriteTimeUtc - started.LastWriteTimeUtc).TotalMinutes, 1);
        }
        try
        {
            result["info"] = JObject.Parse(File.ReadAllText(Path.Combine(folder, "info.json")));
        }
        catch (Exception ex)
        {
            result["error"] = $"{folder}: its info.json could not be read: {ex.Message}";
        }
        return result;
    }

    /// <summary>API route: all kept versions of a film's clips.</summary>
    [API.APIDescription("Lists the kept versions of a film's clips.", "\"clips\": {\"clip name\": [{\"version\": \"v001\", \"done\": true, \"info\": {}}]}")]
    public static async Task<JObject> VSPanelClipList(Session session,
        [API.APIParameter("The film's own name.")] string film)
    {
        if (!Name.IsMatch(film ?? ""))
        {
            return VSPanel.Error("not a film name.");
        }
        try
        {
            JObject clips = [];
            string home = Path.Combine(Root, film);
            if (Directory.Exists(home))
            {
                foreach (string clip in Directory.GetDirectories(home))
                {
                    clips[Path.GetFileName(clip)] = new JArray(Directory.GetDirectories(clip).Where(d => Version.IsMatch(Path.GetFileName(d)))
                        .OrderBy(d => int.Parse(Path.GetFileName(d)[1..])).Select(Describe));
                }
            }
            return new JObject() { ["clips"] = clips };
        }
        catch (Exception ex)
        {
            return VSPanel.Error($"could not list the clips under {Root}: {ex.Message}");
        }
    }

    /// <summary>API route: deletes one version for good (the panel asks before).</summary>
    [API.APIDescription("Deletes one kept version of a clip.", "\"deleted\": true")]
    public static async Task<JObject> VSPanelClipDelete(Session session,
        [API.APIParameter("The film's own name.")] string film,
        [API.APIParameter("The clip's own name.")] string clip,
        [API.APIParameter("The version, eg v002.")] string version)
    {
        if (!Name.IsMatch(film ?? "") || !Name.IsMatch(clip ?? "") || !Version.IsMatch(version ?? ""))
        {
            return VSPanel.Error("not a kept clip.");
        }
        string folder = Path.Combine(Root, film, clip, version);
        try
        {
            foreach (string name in Files)
            {
                File.Delete(Path.Combine(folder, name));
            }
            File.Delete(Path.Combine(folder, FrameName(clip, version)));
            File.Delete(Path.Combine(folder, FrameName(clip, version) + ".tmp"));
            Directory.Delete(folder); // refuses when anything else is in it
            return new JObject() { ["deleted"] = true };
        }
        catch (Exception ex)
        {
            return VSPanel.Error($"{folder} could not be deleted completely: {ex.Message}");
        }
    }
}
