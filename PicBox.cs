using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using SwarmUI.Accounts;
using SwarmUI.Core;
using SwarmUI.Media;
using SwarmUI.Utils;
using SwarmUI.WebAPI;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace ToolboxExtension;

/// <summary>One picture in the pic box.</summary>
public class PicBoxItem
{
    /// <summary>Full path as sent (UNC or drive path).</summary>
    public string Path = "";

    /// <summary>When it was added (UTC, ISO 8601).</summary>
    public string Added = "";

    /// <summary>Status label word, empty = no label.</summary>
    public string Status = "";

    /// <summary>The owner's note.</summary>
    public string Note = "";

    /// <summary>Picture date: from the Swarm file name, else the file's own date (yyyy-MM-dd).</summary>
    public string Date = "";

    /// <summary>Model name: from the picture's Swarm data, else from the file name.</summary>
    public string Model = "";

    /// <summary>The picture's whole Swarm data (sui_image_params and the rest), as read when it was added. Null when it has none.</summary>
    public JObject Metadata = null;
}

/// <summary>The pic box list and its column layout, in Data/Toolbox_PicBox.json (one per Swarm).</summary>
public class PicBoxData
{
    /// <summary>The pictures.</summary>
    public List<PicBoxItem> Items = [];

    /// <summary>Column layout from the browser (order, widths, row height, sort), stored as sent.</summary>
    public JObject Layout = new();

    /// <summary>Path of the list file.</summary>
    public static string FilePath => Utilities.CombinePathWithAbsolute(Program.DataDir, "Toolbox_PicBox.json");

    /// <summary>Folder of the thumbnails.</summary>
    public static string ThumbFolder => Utilities.CombinePathWithAbsolute(Program.DataDir, "Toolbox_PicBoxThumbs");

    /// <summary>Lock for every read and write.</summary>
    public static readonly object Lock = new();

    /// <summary>Lock for the thumbnail files: two rows with the same picture ask for the same file at the same moment.</summary>
    public static readonly object ThumbLock = new();

    /// <summary>Loaded list, null until first use.</summary>
    private static PicBoxData Cached = null;

    /// <summary>Picture file types accepted.</summary>
    public static readonly HashSet<string> Extensions = ["png", "jpg", "jpeg", "webp"];

    /// <summary>The list (call inside the lock). An unreadable file is an error, never an empty list - saving over it would lose it.</summary>
    public static PicBoxData Get()
    {
        if (Cached is not null)
        {
            return Cached;
        }
        PicBoxData loaded = new();
        if (File.Exists(FilePath))
        {
            loaded = JsonConvert.DeserializeObject<PicBoxData>(File.ReadAllText(FilePath), ToolboxSettings.JsonSettings) ?? new();
        }
        loaded.Items ??= [];
        loaded.Layout ??= new();
        Cached = loaded;
        return loaded;
    }

    /// <summary>Writes the list (call inside the lock).</summary>
    public void Save()
    {
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(FilePath)));
        string temp = FilePath + ".tmp";
        File.WriteAllText(temp, JsonConvert.SerializeObject(this, Formatting.Indented));
        File.Move(temp, FilePath, true);
    }

    /// <summary>Same path, any case and slash direction.</summary>
    public static string Key(string path)
    {
        return path.Replace('/', '\\').Trim().ToLowerInvariant();
    }

    /// <summary>The item with this path, or null.</summary>
    public PicBoxItem Find(string path)
    {
        string key = Key(path);
        return Items.FirstOrDefault(i => Key(i.Path) == key);
    }

    /// <summary>File name of the thumbnail of a path.</summary>
    public static string ThumbPath(string path)
    {
        string hash = Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(Key(path))));
        return System.IO.Path.Combine(ThumbFolder, hash + ".jpg");
    }
}

/// <summary>Pic box API: a list of pictures per Swarm with thumbnails, status label, note, use as init.</summary>
public static class PicBox
{
    /// <summary>Registers the API calls.</summary>
    public static void Register()
    {
        API.RegisterAPICall(PicBoxList, false, Toolbox.PermUse);
        API.RegisterAPICall(PicBoxAdd, true, Toolbox.PermUse);
        API.RegisterAPICall(PicBoxUpdate, true, Toolbox.PermUse);
        API.RegisterAPICall(PicBoxRemove, true, Toolbox.PermUse);
        API.RegisterAPICall(PicBoxThumb, false, Toolbox.PermUse);
        API.RegisterAPICall(PicBoxImage, false, Toolbox.PermUse);
        API.RegisterAPICall(PicBoxSaveLayout, true, Toolbox.PermUse);
    }

    /// <summary>An item for the browser (no metadata - that comes with the picture).</summary>
    public static JObject ItemJson(PicBoxItem item)
    {
        return new JObject()
        {
            ["path"] = item.Path,
            ["added"] = item.Added,
            ["status"] = item.Status,
            ["note"] = item.Note,
            ["date"] = item.Date,
            ["model"] = item.Model,
            ["origin"] = Origin(item.Path),
            ["exists"] = File.Exists(item.Path),
            ["has_metadata"] = item.Metadata is not null,
            ["params"] = FullMetadata(item)?["sui_image_params"]
        };
    }

    /// <summary>The PC a path lives on: the server name of a UNC path, else "local".</summary>
    public static string Origin(string path)
    {
        string p = path.Replace('/', '\\');
        if (p.StartsWith("\\\\"))
        {
            string rest = p[2..];
            int slash = rest.IndexOf('\\');
            return slash > 0 ? rest[..slash] : rest;
        }
        return "local";
    }

    /// <summary>Error JSON.</summary>
    public static JObject Error(string text)
    {
        return new JObject() { ["error"] = $"Pic box: {text}" };
    }

    /// <summary>API route: the list and the saved layout.</summary>
    [API.APIDescription("Returns the pic box list and its saved layout.", "\"items\": [...], \"layout\": {...}")]
    public static async Task<JObject> PicBoxList(Session session)
    {
        try
        {
            lock (PicBoxData.Lock)
            {
                PicBoxData data = PicBoxData.Get();
                return new JObject() { ["items"] = new JArray(data.Items.Select(ItemJson)), ["layout"] = data.Layout };
            }
        }
        catch (Exception ex)
        {
            return Error($"could not read {PicBoxData.FilePath}: {ex.Message}");
        }
    }

    /// <summary>Reads one picture: date, model, Swarm data, and writes its thumbnail.</summary>
    public static PicBoxItem ReadPicture(string path)
    {
        byte[] raw = File.ReadAllBytes(path);
        string ext = System.IO.Path.GetExtension(path).TrimStart('.').ToLowerInvariant();
        ImageFile img = new Image(raw, MediaType.GetByExtension(ext));
        PicBoxItem item = new() { Path = path, Added = DateTime.UtcNow.ToString("o") };
        JObject meta = null;
        string metaText = img.GetMetadata();
        if (!string.IsNullOrWhiteSpace(metaText))
        {
            try
            {
                meta = JObject.Parse(metaText);
            }
            catch (JsonException)
            {
                meta = new JObject() { ["raw_metadata"] = metaText };
            }
        }
        item.Metadata = meta;
        string name = System.IO.Path.GetFileNameWithoutExtension(path);
        string[] parts = name.Split(" - ");
        if (parts.Length >= 3 && DateTime.TryParseExact(parts[0], "yyyy-MM-dd", null, System.Globalization.DateTimeStyles.None, out _))
        {
            item.Date = parts[0];
            item.Model = parts[2];
        }
        else
        {
            item.Date = File.GetLastWriteTime(path).ToString("yyyy-MM-dd");
        }
        string model = $"{meta?["sui_image_params"]?["model"]}";
        if (!string.IsNullOrWhiteSpace(model))
        {
            item.Model = model.Replace('\\', '/').Split('/').Last();
            if (item.Model.EndsWith(".safetensors"))
            {
                item.Model = item.Model[..^".safetensors".Length];
            }
        }
        WriteThumb(path, img);
        return item;
    }

    /// <summary>Writes the thumbnail file of a picture (short side 256 px, jpg, no metadata).</summary>
    public static void WriteThumb(string path, ImageFile img)
    {
        ImageFile thumb = img.ToMetadataJpg("");
        lock (PicBoxData.ThumbLock)
        {
            Directory.CreateDirectory(PicBoxData.ThumbFolder);
            File.WriteAllBytes(PicBoxData.ThumbPath(path), thumb.RawData);
        }
    }

    /// <summary>The thumbnail of a picture as a data URL, made first when its file is missing. Null when the picture itself is gone too.</summary>
    public static string ReadThumb(string path)
    {
        string thumb = PicBoxData.ThumbPath(path);
        lock (PicBoxData.ThumbLock)
        {
            if (!File.Exists(thumb))
            {
                if (!File.Exists(path))
                {
                    return null;
                }
                string ext = System.IO.Path.GetExtension(path).TrimStart('.').ToLowerInvariant();
                WriteThumb(path, new Image(File.ReadAllBytes(path), MediaType.GetByExtension(ext)));
            }
            return "data:image/jpeg;base64," + Convert.ToBase64String(File.ReadAllBytes(thumb));
        }
    }

    /// <summary>API route: add pictures. Paths one per line; quotes around a path are dropped. A path already in the box is not added again.</summary>
    [API.APIDescription("Adds pictures to the pic box. 'paths': one full path per line.", "\"added\": n, \"already\": [...], \"failed\": [\"path: why\"]")]
    public static async Task<JObject> PicBoxAdd(Session session,
        [API.APIParameter("Full picture paths, one per line.")] string paths)
    {
        List<string> list = [.. (paths ?? "").Split('\n').Select(p => p.Trim().Trim('"').Trim()).Where(p => p.Length > 0)];
        if (list.Count == 0)
        {
            return Error("no paths sent.");
        }
        JArray already = [], failed = [];
        List<PicBoxItem> read = [];
        foreach (string path in list)
        {
            string ext = System.IO.Path.GetExtension(path).TrimStart('.').ToLowerInvariant();
            if (!PicBoxData.Extensions.Contains(ext))
            {
                failed.Add($"{path}: not a picture (png, jpg, webp)");
                continue;
            }
            bool known;
            lock (PicBoxData.Lock)
            {
                known = PicBoxData.Get().Find(path) is not null || read.Any(r => PicBoxData.Key(r.Path) == PicBoxData.Key(path));
            }
            if (known)
            {
                already.Add(path);
                continue;
            }
            if (!File.Exists(path))
            {
                failed.Add($"{path}: file not found (from this Swarm's PC)");
                continue;
            }
            try
            {
                read.Add(ReadPicture(path));
            }
            catch (Exception ex)
            {
                failed.Add($"{path}: could not read it: {ex.Message}");
            }
        }
        try
        {
            lock (PicBoxData.Lock)
            {
                PicBoxData data = PicBoxData.Get();
                foreach (PicBoxItem item in read)
                {
                    if (data.Find(item.Path) is null)
                    {
                        data.Items.Add(item);
                    }
                }
                data.Save();
            }
        }
        catch (Exception ex)
        {
            return Error($"could not save the list to {PicBoxData.FilePath}: {ex.Message}");
        }
        return new JObject() { ["added"] = read.Count, ["already"] = already, ["failed"] = failed };
    }

    /// <summary>API route: set the status label and note of one picture.</summary>
    [API.APIDescription("Sets status and note of one pic box picture.", "\"success\": true")]
    public static async Task<JObject> PicBoxUpdate(Session session,
        [API.APIParameter("The picture's path as listed.")] string path,
        [API.APIParameter("Status label word, empty for none.")] string status,
        [API.APIParameter("The note.")] string note)
    {
        try
        {
            lock (PicBoxData.Lock)
            {
                PicBoxData data = PicBoxData.Get();
                PicBoxItem item = data.Find(path);
                if (item is null)
                {
                    return Error($"{path} is not in the box (any more).");
                }
                item.Status = (status ?? "").Trim();
                item.Note = note ?? "";
                data.Save();
            }
        }
        catch (Exception ex)
        {
            return Error($"could not save the list to {PicBoxData.FilePath}: {ex.Message}");
        }
        return new JObject() { ["success"] = true };
    }

    /// <summary>API route: take pictures out of the box. The files are not touched.</summary>
    [API.APIDescription("Removes pictures from the pic box (the files stay). 'paths': one per line.", "\"removed\": n")]
    public static async Task<JObject> PicBoxRemove(Session session,
        [API.APIParameter("Paths as listed, one per line.")] string paths)
    {
        HashSet<string> keys = [.. (paths ?? "").Split('\n').Select(p => p.Trim()).Where(p => p.Length > 0).Select(PicBoxData.Key)];
        int removed;
        try
        {
            lock (PicBoxData.Lock)
            {
                PicBoxData data = PicBoxData.Get();
                List<PicBoxItem> gone = [.. data.Items.Where(i => keys.Contains(PicBoxData.Key(i.Path)))];
                data.Items = [.. data.Items.Where(i => !keys.Contains(PicBoxData.Key(i.Path)))];
                data.Save();
                removed = gone.Count;
                foreach (PicBoxItem item in gone)
                {
                    string thumb = PicBoxData.ThumbPath(item.Path);
                    lock (PicBoxData.ThumbLock)
                    {
                        if (File.Exists(thumb))
                        {
                            File.Delete(thumb);
                        }
                    }
                }
            }
        }
        catch (Exception ex)
        {
            return Error($"could not save the list to {PicBoxData.FilePath}: {ex.Message}");
        }
        return new JObject() { ["removed"] = removed };
    }

    /// <summary>The listed item, or null when the path isn't in the box (only listed pictures are ever served).</summary>
    public static PicBoxItem Listed(string path)
    {
        lock (PicBoxData.Lock)
        {
            return PicBoxData.Get().Find(path ?? "");
        }
    }

    /// <summary>API route: the thumbnail of a listed picture, as a data URL. Made again when its file is missing.</summary>
    [API.APIDescription("Returns the thumbnail of a pic box picture as a data URL.", "\"image\": \"data:image/jpeg;base64,...\"")]
    public static async Task<JObject> PicBoxThumb(Session session,
        [API.APIParameter("The picture's path as listed.")] string path)
    {
        PicBoxItem item = Listed(path);
        if (item is null)
        {
            return Error($"{path} is not in the box.");
        }
        try
        {
            string image = ReadThumb(item.Path);
            return image is null ? new JObject() { ["missing"] = true } : new JObject() { ["image"] = image };
        }
        catch (Exception ex)
        {
            return Error($"no thumbnail for {item.Path}: {ex.Message}");
        }
    }

    /// <summary>The item's Swarm data in Swarm's own shape ({"sui_image_params": ...}). Items added by the first version stored only the
    /// params; those are wrapped.</summary>
    public static JObject FullMetadata(PicBoxItem item)
    {
        if (item.Metadata is null)
        {
            return null;
        }
        if (item.Metadata["sui_image_params"] is not null || item.Metadata["raw_metadata"] is not null)
        {
            return item.Metadata;
        }
        return new JObject() { ["sui_image_params"] = item.Metadata };
    }

    /// <summary>API route: the whole picture of a listed item as a data URL, plus its Swarm data (for the big view and use as init).</summary>
    [API.APIDescription("Returns a pic box picture as a data URL, with its Swarm data.", "\"image\": \"data:...\", \"metadata\": \"...\"")]
    public static async Task<JObject> PicBoxImage(Session session,
        [API.APIParameter("The picture's path as listed.")] string path)
    {
        PicBoxItem item = Listed(path);
        if (item is null)
        {
            return Error($"{path} is not in the box.");
        }
        if (!File.Exists(item.Path))
        {
            return Error($"{item.Path}: file not found (from this Swarm's PC).");
        }
        try
        {
            string ext = System.IO.Path.GetExtension(item.Path).TrimStart('.').ToLowerInvariant();
            MediaType type = MediaType.GetByExtension(ext);
            string mime = type?.MimeType ?? "image/png";
            return new JObject()
            {
                ["image"] = $"data:{mime};base64," + Convert.ToBase64String(File.ReadAllBytes(item.Path)),
                ["metadata"] = FullMetadata(item)?.ToString(Formatting.None)
            };
        }
        catch (Exception ex)
        {
            return Error($"could not read {item.Path}: {ex.Message}");
        }
    }

    /// <summary>API route: store the column layout.</summary>
    [API.APIDescription("Stores the pic box column layout.", "\"success\": true")]
    public static async Task<JObject> PicBoxSaveLayout(Session session, JObject raw)
    {
        if (raw["layout"] is not JObject layout)
        {
            return Error("no layout sent.");
        }
        try
        {
            lock (PicBoxData.Lock)
            {
                PicBoxData data = PicBoxData.Get();
                data.Layout = layout;
                data.Save();
            }
        }
        catch (Exception ex)
        {
            return Error($"could not save the layout to {PicBoxData.FilePath}: {ex.Message}");
        }
        return new JObject() { ["success"] = true };
    }
}
