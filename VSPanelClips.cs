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
    public static readonly string[] Files = ["clip.mp4", "still.jpg", "clip.safetensors", "started", "clip.mp4.tmp", "clip.safetensors.tmp", "started.tmp", "info.json"];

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
            ["still"] = file("still.jpg").Exists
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
            Directory.Delete(folder); // refuses when anything else is in it
            return new JObject() { ["deleted"] = true };
        }
        catch (Exception ex)
        {
            return VSPanel.Error($"{folder} could not be deleted completely: {ex.Message}");
        }
    }
}
