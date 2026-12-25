using Newtonsoft.Json.Linq;
using SwarmUI.Accounts;
using SwarmUI.Core;
using SwarmUI.Media;
using SwarmUI.Utils;
using SwarmUI.WebAPI;
using System.IO;

namespace ToolboxExtension;

/// <summary>MoviePanel (a full-page panel over Swarm that edits VideoStages): project files and pictures. Projects are the H3 Prompt
/// Builder's *.h3.json files, in the owner's folder (owner 2026-12-21: "YES!!! with pics (link to) and all"; 2026-12-22: "Keep project files").</summary>
public static class VSPanel
{
    /// <summary>The project folder: Y:\#Backup AI Pics\H3 Prompts on DRIVE (Y: = \\NAS1\Daten).</summary>
    public const string ProjectFolder = @"\\NAS1\Daten\#Backup AI Pics\H3 Prompts";

    /// <summary>Ending of a project file.</summary>
    public const string Ext = ".h3.json";

    /// <summary>Registers the API calls.</summary>
    public static void Register()
    {
        API.RegisterAPICall(VSPanelProjects, false, Toolbox.PermUse);
        API.RegisterAPICall(VSPanelOpen, false, Toolbox.PermUse);
        API.RegisterAPICall(VSPanelSave, true, Toolbox.PermUse);
        API.RegisterAPICall(VSPanelKeep, true, Toolbox.PermUse);
        API.RegisterAPICall(VSPanelEarlier, false, Toolbox.PermUse);
        API.RegisterAPICall(VSPanelImage, false, Toolbox.PermUse);
        API.RegisterAPICall(VSPanelThumb, false, Toolbox.PermUse);
        API.RegisterAPICall(VSPanelMedia, false, Toolbox.PermUse);
        VSPanelClips.Register();
    }

    /// <summary>Video and sound files the panel takes by path (owner 2026-12-22: "Yes, by path").</summary>
    public static readonly Dictionary<string, string> MediaTypes = new()
    {
        ["mp4"] = "video/mp4", ["m4v"] = "video/mp4", ["webm"] = "video/webm", ["mov"] = "video/quicktime", ["mkv"] = "video/x-matroska",
        ["mp3"] = "audio/mpeg", ["wav"] = "audio/wav", ["flac"] = "audio/flac", ["ogg"] = "audio/ogg", ["m4a"] = "audio/mp4", ["aac"] = "audio/aac", ["opus"] = "audio/ogg"
    };

    /// <summary>API route: a video or sound file of this Swarm's PC as a data URL (source video, clip audio, voices).</summary>
    [API.APIDescription("Returns a video or sound file as a data URL.", "\"data\": \"data:...\", \"kind\": \"video\" or \"audio\"")]
    public static async Task<JObject> VSPanelMedia(Session session,
        [API.APIParameter("The file's full path on this Swarm's PC.")] string path)
    {
        path = (path ?? "").Trim().Trim('"');
        string ext = Path.GetExtension(path).TrimStart('.').ToLowerInvariant();
        if (!MediaTypes.TryGetValue(ext, out string mime))
        {
            return Error($"{path} is not a video or sound file ({string.Join(", ", MediaTypes.Keys)}).");
        }
        if (!File.Exists(path))
        {
            return Error($"{path}: file not found (from this Swarm's PC).");
        }
        try
        {
            return new JObject()
            {
                ["data"] = $"data:{mime};base64," + Convert.ToBase64String(await File.ReadAllBytesAsync(path)),
                ["kind"] = mime.StartsWith("video") ? "video" : "audio"
            };
        }
        catch (Exception ex)
        {
            return Error($"could not read {path}: {ex.Message}");
        }
    }

    /// <summary>Error JSON.</summary>
    public static JObject Error(string text)
    {
        return new JObject() { ["error"] = $"MoviePanel: {text}" };
    }

    /// <summary>The full path of a project name, or null for a name that is not a plain file name.</summary>
    public static string ProjectPath(string name)
    {
        name = (name ?? "").Trim();
        if (name.Length == 0 || name.IndexOfAny(['\\', '/', ':']) >= 0 || name.Contains(".."))
        {
            return null;
        }
        if (!name.EndsWith(Ext, StringComparison.OrdinalIgnoreCase))
        {
            name += Ext;
        }
        return Path.Combine(ProjectFolder, name);
    }

    /// <summary>What the Open list shows of one project: first picture, note, clips (seconds, skipped), LoRAs, start of the first clip's
    /// action (owner 2026-12-23: "in 3 days, i will have NO idea what those projects were").</summary>
    public static JObject Describe(string file)
    {
        try
        {
            JObject data = JObject.Parse(File.ReadAllText(file));
            JArray fields = data["clips"] as JArray ?? [];
            JArray clips = (data["videostages"] as JObject)?["clips"] as JArray ?? [];
            JObject first = fields.FirstOrDefault() as JObject;
            string text = $"{(first?["values"] as JObject)?["action"]}";
            if (string.IsNullOrWhiteSpace(text))
            {
                text = $"{first?["raw"]}";
            }
            text = text.Trim();
            return new JObject()
            {
                ["picture"] = $"{(data["pictures"] as JArray)?.FirstOrDefault()}",
                ["note"] = $"{data["note"]}",
                ["clip_count"] = clips.Count > 0 ? clips.Count : fields.Count,
                ["clips"] = new JArray(clips.OfType<JObject>().Select(c => new JObject() { ["duration"] = c["duration"], ["skipped"] = $"{c["skipped"]}" == "True" })),
                ["loras"] = new JArray(clips.OfType<JObject>().SelectMany(c => (c["stages"] as JArray ?? []).OfType<JObject>())
                    .SelectMany(s => (s["loras"] as JArray ?? []).OfType<JObject>()).Select(l => $"{l["name"]}").Where(n => n != "").Distinct()),
                ["text"] = text.Length > 400 ? text[..400] : text
            };
        }
        catch (Exception ex)
        {
            return new JObject() { ["error"] = $"could not read this file: {ex.Message}" };
        }
    }

    /// <summary>API route: the project files, newest first.</summary>
    [API.APIDescription("Lists the MoviePanel project files.", "\"folder\": \"...\", \"files\": [{\"name\": \"...\", \"modified\": \"...\", \"info\": {}}]")]
    public static async Task<JObject> VSPanelProjects(Session session,
        [API.APIParameter("Also read each file: picture, note, clips, LoRAs, text.")] bool details = false)
    {
        try
        {
            if (!Directory.Exists(ProjectFolder))
            {
                return Error($"the project folder {ProjectFolder} cannot be reached from this Swarm's PC.");
            }
            // how many earlier states each project has, for the Open list's "Earlier saves" button
            Dictionary<string, int> earlier = new(StringComparer.OrdinalIgnoreCase);
            if (details && Directory.Exists(HistoryFolder))
            {
                foreach (string name in Directory.EnumerateFiles(HistoryFolder, "*" + Ext).Select(Path.GetFileName))
                {
                    if (HistoryFile.Match(name) is { Success: true } m)
                    {
                        earlier[m.Groups[1].Value] = earlier.GetValueOrDefault(m.Groups[1].Value) + 1;
                    }
                }
            }
            JArray files = new(new DirectoryInfo(ProjectFolder).GetFiles("*" + Ext).OrderByDescending(f => f.LastWriteTime)
                .Select(f => new JObject() { ["name"] = f.Name, ["modified"] = f.LastWriteTime.ToString("yyyy-MM-dd HH:mm"), ["info"] = details ? Describe(f.FullName) : null, ["earlier"] = earlier.GetValueOrDefault(BaseName(f.FullName)) }));
            return new JObject() { ["folder"] = ProjectFolder, ["files"] = files, ["unsaved"] = earlier.GetValueOrDefault(Unsaved) };
        }
        catch (Exception ex)
        {
            return Error($"could not list {ProjectFolder}: {ex.Message}");
        }
    }

    /// <summary>API route: one project file's text.</summary>
    [API.APIDescription("Reads a MoviePanel project file.", "\"name\": \"...\", \"data\": \"...\"")]
    public static async Task<JObject> VSPanelOpen(Session session,
        [API.APIParameter("The file name, as listed.")] string name,
        [API.APIParameter("True: an earlier state from the History folder, by its name there.")] bool earlier = false)
    {
        string path = ProjectPath(name);
        if (path is null)
        {
            return Error($"'{name}' is not a file name.");
        }
        if (earlier)
        {
            path = Path.Combine(HistoryFolder, Path.GetFileName(path));
        }
        try
        {
            return new JObject() { ["name"] = Path.GetFileName(path), ["data"] = File.ReadAllText(path) };
        }
        catch (Exception ex)
        {
            return Error($"could not read {path}: {ex.Message}");
        }
    }

    /// <summary>API route: write a project file (through a .tmp file, so a failed write never leaves half a file).</summary>
    [API.APIDescription("Writes a MoviePanel project file.", "\"name\": \"...\"")]
    public static async Task<JObject> VSPanelSave(Session session,
        [API.APIParameter("The file name; .h3.json is added when missing.")] string name,
        [API.APIParameter("The project as JSON text.")] string data)
    {
        string path = ProjectPath(name);
        if (path is null)
        {
            return Error($"'{name}' is not a file name.");
        }
        try
        {
            JObject.Parse(data);
            Directory.CreateDirectory(ProjectFolder);
            if (File.Exists(path))
            {
                // owner 2026-12-25: "save versioning...?" - the file as it was goes to History before it is written over. No copy, no save.
                string kept = Path.Combine(HistoryFolder, HistoryName(BaseName(path), File.GetLastWriteTime(path), "saved"));
                try
                {
                    Directory.CreateDirectory(HistoryFolder);
                    if (!File.Exists(kept))
                    {
                        File.Copy(path, kept);
                    }
                }
                catch (Exception ex)
                {
                    return Error($"NOT saved: the file as it was could not be kept as {kept} ({ex.Message}), so it was not written over.");
                }
            }
            File.WriteAllText(path + ".tmp", data);
            File.Move(path + ".tmp", path, true);
            return new JObject() { ["name"] = Path.GetFileName(path) };
        }
        catch (Exception ex)
        {
            return Error($"could not write {path}: {ex.Message}");
        }
    }

    // ---------- earlier states of a project (owner 2026-12-25: "autosave also a thing i had in mind, but not without versioning, taht would be
    // too dangerous"): History\<project> <date> <time> saved|before make.h3.json. Nothing in it is deleted or written over by itself. ----------

    /// <summary>Where the earlier states are kept: a folder of its own, so that the Open list shows the projects only.</summary>
    public static readonly string HistoryFolder = Path.Combine(ProjectFolder, "History");

    /// <summary>'saved' = a project file as it was before a Save wrote over it; 'before make' = the panel's state when a Make button was pressed.</summary>
    public static readonly System.Text.RegularExpressions.Regex HistoryFile = new(@"^(.+) (\d{4}-\d\d-\d\d) (\d\d)-(\d\d)-(\d\d) (saved|before make)\.h3\.json$",
        System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.Compiled);

    /// <summary>The name under which the states of a project that was never saved are kept.</summary>
    public const string Unsaved = "Unsaved project";

    /// <summary>A project file's name without its ending.</summary>
    public static string BaseName(string path)
    {
        string name = Path.GetFileName(path);
        return name.EndsWith(Ext, StringComparison.OrdinalIgnoreCase) ? name[..^Ext.Length] : name;
    }

    public static string HistoryName(string project, DateTime when, string why)
    {
        return $"{project} {when:yyyy-MM-dd HH-mm-ss} {why}{Ext}";
    }

    /// <summary>The earlier states of one project, newest first (the names sort by their time).</summary>
    public static List<FileInfo> HistoryOf(string project)
    {
        if (!Directory.Exists(HistoryFolder))
        {
            return [];
        }
        return [.. new DirectoryInfo(HistoryFolder).GetFiles("*" + Ext)
            .Where(f => HistoryFile.Match(f.Name) is { Success: true } m && m.Groups[1].Value.Equals(project, StringComparison.OrdinalIgnoreCase))
            .OrderByDescending(f => f.Name, StringComparer.OrdinalIgnoreCase)];
    }

    /// <summary>API route: keeps the panel's state as it is now, before clips are made from it. The project file itself is not touched.</summary>
    [API.APIDescription("Keeps a MoviePanel project's present state in the History folder.", "\"kept\": \"file name\", or null when the newest kept state is the same")]
    public static async Task<JObject> VSPanelKeep(Session session,
        [API.APIParameter("The project's file name; empty for a project that was never saved.")] string name,
        [API.APIParameter("The project as JSON text.")] string data)
    {
        string path = ProjectPath(string.IsNullOrWhiteSpace(name) ? Unsaved : name);
        if (path is null)
        {
            return Error($"'{name}' is not a file name.");
        }
        string project = BaseName(path);
        try
        {
            JObject.Parse(data);
            if (!Directory.Exists(ProjectFolder))
            {
                return Error($"the project folder {ProjectFolder} cannot be reached from this Swarm's PC.");
            }
            // the same as the file, or as the newest kept state: there is nothing new to keep
            FileInfo newest = HistoryOf(project).FirstOrDefault();
            if ((File.Exists(path) && File.ReadAllText(path) == data) || (newest is not null && File.ReadAllText(newest.FullName) == data))
            {
                return new JObject() { ["kept"] = null };
            }
            Directory.CreateDirectory(HistoryFolder);
            string kept = Path.Combine(HistoryFolder, HistoryName(project, DateTime.Now, "before make"));
            File.WriteAllText(kept + ".tmp", data);
            File.Move(kept + ".tmp", kept, false);
            return new JObject() { ["kept"] = Path.GetFileName(kept) };
        }
        catch (Exception ex)
        {
            return Error($"the state before this Make could not be kept in {HistoryFolder}: {ex.Message}");
        }
    }

    /// <summary>API route: the earlier states of one project, newest first.</summary>
    [API.APIDescription("Lists the earlier states of a MoviePanel project.", "\"folder\": \"...\", \"total\": 0, \"files\": [{\"name\": \"...\", \"when\": \"...\", \"why\": \"...\", \"info\": {}}]")]
    public static async Task<JObject> VSPanelEarlier(Session session,
        [API.APIParameter("The project's file name.")] string name,
        [API.APIParameter("How many to list, newest first; 0 = all.")] int limit = 50)
    {
        string path = ProjectPath(name);
        if (path is null)
        {
            return Error($"'{name}' is not a file name.");
        }
        try
        {
            List<FileInfo> all = HistoryOf(BaseName(path));
            JArray files = new((limit > 0 ? all.Take(limit) : all).Select(f =>
            {
                var m = HistoryFile.Match(f.Name);
                return new JObject()
                {
                    ["name"] = f.Name, ["when"] = $"{m.Groups[2].Value} {m.Groups[3].Value}:{m.Groups[4].Value}:{m.Groups[5].Value}",
                    ["why"] = m.Groups[6].Value.ToLowerInvariant(), ["info"] = Describe(f.FullName)
                };
            }));
            return new JObject() { ["folder"] = HistoryFolder, ["total"] = all.Count, ["files"] = files };
        }
        catch (Exception ex)
        {
            return Error($"could not list {HistoryFolder}: {ex.Message}");
        }
    }

    /// <summary>API route: a small version of a picture, for the Open list. Kept in the Pic Box's thumbnail folder.</summary>
    [API.APIDescription("Returns a thumbnail of a picture as a data URL.", "\"image\": \"data:image/jpeg;base64,...\"")]
    public static async Task<JObject> VSPanelThumb(Session session,
        [API.APIParameter("The picture's full path on this Swarm's PC.")] string path)
    {
        path = (path ?? "").Trim().Trim('"');
        string ext = Path.GetExtension(path).TrimStart('.').ToLowerInvariant();
        if (!PicBoxData.Extensions.Contains(ext))
        {
            return Error($"{path} is not a picture (png, jpg, jpeg, webp).");
        }
        if (!File.Exists(path))
        {
            return new JObject() { ["missing"] = true };
        }
        try
        {
            string image = PicBox.ReadThumb(path);
            return image is null ? new JObject() { ["missing"] = true } : new JObject() { ["image"] = image };
        }
        catch (Exception ex)
        {
            return Error($"no thumbnail for {path}: {ex.Message}");
        }
    }

    /// <summary>API route: a picture file of this Swarm's PC as a data URL (project pictures, references).</summary>
    [API.APIDescription("Returns a picture as a data URL.", "\"image\": \"data:...\"")]
    public static async Task<JObject> VSPanelImage(Session session,
        [API.APIParameter("The picture's full path on this Swarm's PC.")] string path)
    {
        path = (path ?? "").Trim().Trim('"');
        string ext = Path.GetExtension(path).TrimStart('.').ToLowerInvariant();
        if (!PicBoxData.Extensions.Contains(ext))
        {
            return Error($"{path} is not a picture (png, jpg, jpeg, webp).");
        }
        if (!File.Exists(path))
        {
            return Error($"{path}: file not found (from this Swarm's PC).");
        }
        try
        {
            string mime = MediaType.GetByExtension(ext)?.MimeType ?? "image/png";
            return new JObject() { ["image"] = $"data:{mime};base64," + Convert.ToBase64String(File.ReadAllBytes(path)) };
        }
        catch (Exception ex)
        {
            return Error($"could not read {path}: {ex.Message}");
        }
    }
}
