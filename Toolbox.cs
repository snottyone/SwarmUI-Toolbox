using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using SwarmUI.Accounts;
using SwarmUI.Builtin_ComfyUIBackend;
using SwarmUI.Core;
using SwarmUI.Text2Image;
using SwarmUI.Utils;
using SwarmUI.WebAPI;
using System.IO;
using System.Text;

namespace ToolboxExtension;

/// <summary>Toolbox: a restart button (stop + Generate Forever), image keys, a prompt edit mode in the negative box, a lock for the
/// previews bar, a picture stays chosen after deleting the top/bottom one, left/right pair variables, <var:c1>/<var:c2> colours and an autocomplete file editor. Setup: Tools tab > Toolbox.</summary>
public class Toolbox : Extension
{
    /// <summary>Permission group.</summary>
    public static PermInfoGroup PermGroup = new("Toolbox", "Permissions of the Toolbox extension.");

    /// <summary>Use the toolbox (read its setup).</summary>
    public static PermInfo PermUse;

    /// <summary>Change the toolbox setup.</summary>
    public static PermInfo PermSettings;

    /// <summary>Read and overwrite the autocomplete file.</summary>
    public static PermInfo PermAutocomplete;

    /// <summary>Added to the image's wildcard seed for the toolbox's own random picks, so Swarm's own wildcard picks stay as they are.</summary>
    public const int SeedOffset = 4271;

    /// <summary>The colours from colours.txt.</summary>
    public static List<ColourEntry> Colours = [];

    /// <summary>One write of the autocomplete file at a time.</summary>
    public static readonly object AutocompleteLock = new();

    /// <summary>Fills the extension's info.</summary>
    public Toolbox()
    {
        ExtensionAuthor = "Snotty";
        Description = "Restart button (stop + Generate Forever), image keys, prompt edit mode in the negative box, lock for the previews bar, left/right and colour variables, autocomplete file editor. Setup in the Tools tab.";
        License = "MIT";
        ReadmeURL = "https://github.com/snottyone/SwarmUI-Toolbox";
        Tags = ["tools", "ui"];
    }

    /// <inheritdoc/>
    public override void OnPreInit()
    {
        // the H3 nodes for the MoviePanel's "Generate without VS"
        string nodes = Path.GetFullPath(Utilities.CombinePathWithAbsolute(Environment.CurrentDirectory, $"{FilePath}ComfyNodes"));
        if (!Directory.Exists(nodes))
        {
            Logs.Error($"Toolbox: the folder {nodes} is missing - the MoviePanel's 'Generate without VS' will not work.");
            return;
        }
        ComfyUISelfStartBackend.CustomNodePaths.Add(nodes);
    }

    /// <inheritdoc/>
    public override void OnInit()
    {
        ScriptFiles.Add("Assets/toolbox.js");
        StyleSheetFiles.Add("Assets/toolbox.css");
        PermUse = Permissions.Register(new("toolbox_use", "Use Toolbox", "Allows using the Toolbox features.", PermissionDefault.USER, PermGroup));
        PermSettings = Permissions.Register(new("toolbox_settings", "Edit Toolbox Setup", "Allows changing the Toolbox setup (switches, left/right pairs).", PermissionDefault.USER, PermGroup));
        PermAutocomplete = Permissions.Register(new("toolbox_autocomplete", "Edit Autocomplete File", "Allows reading and overwriting the autocomplete word list chosen in User Settings > AutoComplete > Source.", PermissionDefault.ADMINS, PermGroup, PermSafetyLevel.RISKY));
        API.RegisterAPICall(ToolboxGetSettings, false, PermUse);
        API.RegisterAPICall(ToolboxSaveSettings, true, PermSettings);
        API.RegisterAPICall(ToolboxGetAutocomplete, false, PermAutocomplete);
        API.RegisterAPICall(ToolboxSaveAutocomplete, true, PermAutocomplete);
        API.RegisterAPICall(ToolboxGetColours, false, PermUse);
        API.RegisterAPICall(ToolboxSaveColours, true, PermSettings);
        PicBox.Register();
        ScriptFiles.Add("Assets/picbox.js");
        ScriptFiles.Add("Assets/dlname.js");
        VSPanel.Register();
        ScriptFiles.Add("Assets/vsworkflow.js");
        ScriptFiles.Add("Assets/vspanel.js");
        ScriptFiles.Add("Assets/vsclips.js");
        StyleSheetFiles.Add("Assets/vspanel.css");
        OtherAssets.AddRange(["Assets/h3/first_clip.txt", "Assets/h3/next_clip.txt", "Assets/h3/continue_clip.txt", "Assets/h3/choices.txt"]);
        LoadColours();
        HookVariables();
    }

    /// <summary>The colour list that comes with the extension (colours.txt in its folder); set when the extension starts.</summary>
    public static string ShippedColoursPath = "colours.txt";

    /// <summary>One write of the colour list at a time.</summary>
    public static readonly object ColoursLock = new();

    /// <summary>Reads the colours: the user's own list when there is one (owner 2026-12-25: "we also give them the color variable with no
    /// option to define them, that won't work"), else colours.txt from the extension folder.</summary>
    public void LoadColours()
    {
        ShippedColoursPath = Path.Combine(FilePath, "colours.txt");
        string path = File.Exists(UserColoursPath) ? UserColoursPath : ShippedColoursPath;
        try
        {
            Colours = ColourList.Parse(File.ReadAllLines(path));
            if (Colours.Count == 0)
            {
                Logs.Error($"Toolbox: no colours found in {path} - <var:c1> and <var:c2> stay empty.");
            }
        }
        catch (Exception ex)
        {
            Logs.Error($"Toolbox: could not read {path} - <var:c1> and <var:c2> stay empty: {ex.Message}");
        }
    }

    /// <summary>Swarm's 'var' tag gets a step in front: a toolbox variable that the prompt hasn't set itself is filled first.
    /// Swarm has no hook for this, so its processor is wrapped.</summary>
    public static void HookVariables()
    {
        Func<string, T2IPromptHandling.PromptTagContext, string> original = T2IPromptHandling.PromptTagProcessors["var"];
        T2IPromptHandling.PromptTagProcessors["var"] = (data, context) =>
        {
            string name = string.IsNullOrWhiteSpace(data) ? context.PreData : data;
            if (name is not null && !context.Variables.ContainsKey(name))
            {
                FillVariables(context, name);
            }
            return original(data, context);
        };
    }

    /// <summary>When the name is one of the toolbox variables, fills all of them for this image (only those the prompt hasn't set).
    /// One roll per image from the image's wildcard seed: the prompt and the negative prompt get the same values, and reusing the image's
    /// parameters gives the same values again. Pairs are rolled first (in list order), then the colours.
    /// A pair's third variable (owner 2026-12-25: "&lt;var:dir&gt; for either just one ..., or for a third, independently randomized") is rolled by
    /// itself. Rolls that did not exist before 2026-12-25 (the third variable, rows made since then) each come from a sequence of their own, so
    /// that the older rows and the colours of an old picture's parameters come out as they did. Capitals in the name do not count.</summary>
    public static void FillVariables(T2IPromptHandling.PromptTagContext context, string name)
    {
        ToolboxSettings settings = ToolboxSettings.Get();
        bool isPair = settings.PairsOn && settings.Pairs.Any(p => p.On && p.Has(name));
        bool isColour = settings.ColoursOn && ColourNames.Contains(name, StringComparer.OrdinalIgnoreCase);
        if (!isPair && !isColour)
        {
            return;
        }
        int seed = unchecked((int)context.Input.GetWildcardSeed() + SeedOffset);
        Random random = new(seed);
        List<string> filled = [];
        if (settings.PairsOn)
        {
            foreach (VarPair pair in settings.Pairs)
            {
                // a row that is switched off still takes its roll: switching a row must not change what the other rows and the colours get
                bool swap = (pair.Own ? new Random(unchecked(seed + StableHash("pair:" + pair.NameA))) : random).Next(2) == 1;
                bool second = new Random(unchecked(seed + StableHash("either:" + pair.NameA))).Next(2) == 1;
                if (!pair.On)
                {
                    continue;
                }
                context.Variables.TryAdd(pair.NameA, swap ? pair.TextB : pair.TextA);
                context.Variables.TryAdd(pair.NameB, swap ? pair.TextA : pair.TextB);
                filled.AddRange([pair.NameA, pair.NameB]);
                if (pair.NameC.Length > 0)
                {
                    context.Variables.TryAdd(pair.NameC, second ? pair.TextB : pair.TextA);
                    filled.Add(pair.NameC);
                }
            }
        }
        if (settings.ColoursOn && Colours.Count > 0)
        {
            (string c1, string c2) = ColourList.Pick(Colours, random);
            context.Variables.TryAdd("c1", c1);
            context.Variables.TryAdd("c2", c2);
            filled.AddRange(ColourNames);
        }
        // written with other capitals (<var:Dir>): the same value under the name as it was typed, Swarm looks it up exactly
        if (!context.Variables.ContainsKey(name) && filled.FirstOrDefault(n => n.Equals(name, StringComparison.OrdinalIgnoreCase)) is string known
            && context.Variables.TryGetValue(known, out string value))
        {
            context.Variables.TryAdd(name, value);
        }
    }

    /// <summary>The colour variables.</summary>
    public static readonly string[] ColourNames = ["c1", "c2"];

    /// <summary>The same number for the same text on every start of Swarm (string.GetHashCode is not).</summary>
    public static int StableHash(string text)
    {
        unchecked
        {
            uint hash = 2166136261;
            foreach (char c in text)
            {
                hash = (hash ^ c) * 16777619;
            }
            return (int)hash;
        }
    }

    /// <summary>The user's own colour list, beside the setup file: an update of the extension does not touch it.</summary>
    public static string UserColoursPath => Utilities.CombinePathWithAbsolute(Program.DataDir, "Toolbox_colours.txt");

    /// <summary>API route: the colour list for the editor - the user's own, or the one that comes with the extension while there is none.</summary>
    [API.APIDescription("Returns the colour list of <var:c1> and <var:c2>.", "\"path\": \"...\", \"text\": \"...\", \"own\": true")]
    public static async Task<JObject> ToolboxGetColours(Session session)
    {
        bool own = File.Exists(UserColoursPath);
        string path = own ? UserColoursPath : ShippedColoursPath;
        try
        {
            return new JObject() { ["path"] = Path.GetFullPath(UserColoursPath), ["text"] = File.ReadAllText(path), ["own"] = own };
        }
        catch (Exception ex)
        {
            return new JObject() { ["error"] = $"Toolbox: could not read {path}: {ex.Message}" };
        }
    }

    /// <summary>API route: saves the user's colour list and uses it at once. A list without one usable line is not saved.</summary>
    [API.APIDescription("Saves the user's colour list of <var:c1> and <var:c2>.", "\"success\": true, \"count\": 12")]
    public static async Task<JObject> ToolboxSaveColours(Session session,
        [API.APIParameter("The whole new text of the list.")] string text)
    {
        string[] lines = (text ?? "").Replace("\r\n", "\n").Split('\n');
        List<ColourEntry> colours = ColourList.Parse(lines);
        if (colours.Count == 0)
        {
            return new JObject() { ["error"] = "Toolbox: not saved - no line of the list is usable. A line looks like: Red: combines with white, black, gold." };
        }
        string path = UserColoursPath;
        try
        {
            lock (ColoursLock)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path)));
                string temp = path + ".toolbox.tmp";
                File.WriteAllText(temp, string.Join(Environment.NewLine, lines), new UTF8Encoding(false));
                File.Move(temp, path, true);
                Colours = colours;
            }
            return new JObject() { ["success"] = true, ["count"] = colours.Count };
        }
        catch (Exception ex)
        {
            return new JObject() { ["error"] = $"Toolbox: could not write {path}: {ex.Message}" };
        }
    }

    /// <summary>API route: read the setup.</summary>
    [API.APIDescription("Returns the Toolbox setup.", "\"settings\": {...}")]
    public static async Task<JObject> ToolboxGetSettings(Session session)
    {
        return new JObject() { ["settings"] = ToolboxSettings.Get().ToJson() };
    }

    /// <summary>API route: save the whole setup.</summary>
    [API.APIDescription("Saves the whole Toolbox setup. Send 'settings' as returned by ToolboxGetSettings.", "\"success\": true, \"settings\": {...}")]
    public static async Task<JObject> ToolboxSaveSettings(Session session, JObject raw)
    {
        if (raw["settings"] is not JObject json)
        {
            return new JObject() { ["error"] = "Toolbox: no settings sent." };
        }
        ToolboxSettings settings;
        try
        {
            settings = ToolboxSettings.FromJson(json);
        }
        catch (Exception ex)
        {
            return new JObject() { ["error"] = $"Toolbox: unreadable settings: {ex.Message}" };
        }
        string problem = settings.Check();
        if (problem is not null)
        {
            return new JObject() { ["error"] = problem };
        }
        try
        {
            settings.Save();
        }
        catch (Exception ex)
        {
            return new JObject() { ["error"] = $"Toolbox: could not save the setup to {ToolboxSettings.FilePath}: {ex.Message}" };
        }
        return new JObject() { ["success"] = true, ["settings"] = settings.ToJson() };
    }

    /// <summary>The full path of the user's autocomplete file, or an error text.</summary>
    public static string AutocompletePath(Session session, out string file, out string error)
    {
        file = session.User.Settings.AutoComplete.Source;
        error = null;
        if (string.IsNullOrWhiteSpace(file))
        {
            error = "Toolbox: no autocomplete file chosen (User Settings > AutoComplete > Source).";
            return null;
        }
        string folder = Path.GetFullPath(AutoCompleteListHelper.FolderPath);
        string path = Path.GetFullPath(Path.Combine(folder, file));
        if (!path.StartsWith(folder + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
        {
            error = $"Toolbox: the autocomplete file '{file}' is not inside {folder}.";
            return null;
        }
        if (!File.Exists(path))
        {
            error = $"Toolbox: the autocomplete file {path} does not exist.";
            return null;
        }
        return path;
    }

    /// <summary>API route: read the autocomplete file.</summary>
    [API.APIDescription("Returns the autocomplete file chosen in User Settings > AutoComplete > Source.", "\"file\": \"...\", \"path\": \"...\", \"text\": \"...\"")]
    public static async Task<JObject> ToolboxGetAutocomplete(Session session)
    {
        string path = AutocompletePath(session, out string file, out string error);
        if (path is null)
        {
            return new JObject() { ["error"] = error };
        }
        try
        {
            return new JObject() { ["file"] = file, ["path"] = path, ["text"] = File.ReadAllText(path) };
        }
        catch (Exception ex)
        {
            return new JObject() { ["error"] = $"Toolbox: could not read {path}: {ex.Message}" };
        }
    }

    /// <summary>API route: overwrite the autocomplete file. Line ends stay CRLF when the file had CRLF; Swarm's cached copy of the list is dropped.</summary>
    [API.APIDescription("Overwrites the autocomplete file chosen in User Settings > AutoComplete > Source.", "\"success\": true")]
    public static async Task<JObject> ToolboxSaveAutocomplete(Session session,
        [API.APIParameter("The whole new text of the file.")] string text)
    {
        string path = AutocompletePath(session, out string file, out string error);
        if (path is null)
        {
            return new JObject() { ["error"] = error };
        }
        try
        {
            lock (AutocompleteLock)
            {
                string old = File.ReadAllText(path);
                string content = (text ?? "").Replace("\r\n", "\n");
                if (old.Contains("\r\n"))
                {
                    content = content.Replace("\n", "\r\n");
                }
                string temp = path + ".toolbox.tmp";
                File.WriteAllText(temp, content, new UTF8Encoding(false));
                File.Move(temp, path, true);
                AutoCompleteListHelper.AutoCompletionLists.TryRemove(file, out _);
            }
            return new JObject() { ["success"] = true };
        }
        catch (Exception ex)
        {
            return new JObject() { ["error"] = $"Toolbox: could not write {path}: {ex.Message}" };
        }
    }
}

/// <summary>A pair of variables that get two texts in random order, eg L/R = "on the left side"/"on the right side".</summary>
public class VarPair
{
    /// <summary>First variable name, used as &lt;var:NameA&gt;.</summary>
    public string NameA = "";

    /// <summary>First text.</summary>
    public string TextA = "";

    /// <summary>Second variable name.</summary>
    public string NameB = "";

    /// <summary>Second text.</summary>
    public string TextB = "";

    /// <summary>Third variable name, or empty: one of the two texts, rolled by itself (not tied to the order of the other two).</summary>
    public string NameC = "";

    /// <summary>The row is in use (owner 2026-12-25: "put a checkbox in each row to let ppl disable").</summary>
    public bool On = true;

    /// <summary>The row rolls from a sequence of its own. False for rows from before 2026-12-25: they keep rolling one after the other, with
    /// the colours after them, so that an old picture's parameters give what they gave.</summary>
    public bool Own = false;

    /// <summary>Is this one of the row's variable names? Capitals do not count.</summary>
    public bool Has(string name)
    {
        return NameA.Equals(name, StringComparison.OrdinalIgnoreCase) || NameB.Equals(name, StringComparison.OrdinalIgnoreCase)
            || (NameC.Length > 0 && NameC.Equals(name, StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>The row every setup gets: a random direction, its opposite, and a third direction rolled by itself (owner 2026-12-25:
    /// "&lt;var:LR&gt; and &lt;var:RL&gt; for random and opposite and &lt;var:dir&gt; for either just one ..., or for a third").</summary>
    public static VarPair DirectionPreset()
    {
        return new() { NameA = "LR", TextA = "on the left side", NameB = "RL", TextB = "on the right side", NameC = "dir", Own = true };
    }
}

/// <summary>A pic box status label: its word and colour.</summary>
public class PicBoxLabel
{
    /// <summary>The word shown, eg "to do".</summary>
    public string Word = "";

    /// <summary>Colour as #rrggbb.</summary>
    public string Colour = "#555555";
}

/// <summary>A short name shown for a model in the pic box.</summary>
public class ModelNick
{
    /// <summary>Model name as in the picture's data (without folder and .safetensors).</summary>
    public string Model = "";

    /// <summary>The short name.</summary>
    public string Nick = "";
}

/// <summary>The Toolbox setup, in Data/Toolbox.json.</summary>
public class ToolboxSettings
{
    /// <summary>The restart button between Generate and Stop.</summary>
    public bool RestartButton = true;

    /// <summary>The image keys (a/d, s, q, x, e). Off at first: What the Duck's keys would fire as well while it is installed.</summary>
    public bool Keys = false;

    /// <summary>The edit button in the negative prompt box.</summary>
    public bool PromptEdit = true;

    /// <summary>Edit mode starts with a copy of the prompt.</summary>
    public bool PromptEditCopy = true;

    /// <summary>Red frame around the prompt box while its &lt; and &gt; don't match (Swarm then leaves the tags unfilled, without a message).</summary>
    public bool BracketCheck = true;

    /// <summary>The bar between the picture and the previews can't be moved.</summary>
    public bool LockPreviewsBar = true;

    /// <summary>After a delete at the top/bottom of the previews, where Swarm can't move in its set direction, the neighbour on the other side is chosen.</summary>
    public bool DeleteFallback = true;

    /// <summary>After a Stop (Swarm's Stop, the e key, the restart button), the picture last chosen before the stopped one comes back.</summary>
    public bool StopRestore = true;

    /// <summary>The left/right pairs are filled.</summary>
    public bool PairsOn = true;

    /// <summary>&lt;var:c1&gt; and &lt;var:c2&gt; are filled.</summary>
    public bool ColoursOn = true;

    /// <summary>The pairs.</summary>
    public List<VarPair> Pairs = [VarPair.DirectionPreset()];

    /// <summary>Which preset rows this setup has been given: 0 = a setup file from before the LR / RL / dir row. A setup file without this
    /// number gets the row added once (AddPresets); rows that are there are never changed.</summary>
    public int Presets = 0;

    /// <summary>The newest preset set.</summary>
    public const int CurrentPresets = 1;

    /// <summary>Adds the preset rows this setup has not been given yet.</summary>
    public void AddPresets()
    {
        if (Presets < 1)
        {
            VarPair preset = VarPair.DirectionPreset();
            if (Pairs.Any(p => p.Has(preset.NameA) || p.Has(preset.NameB) || p.Has(preset.NameC)))
            {
                Logs.Info($"Toolbox: the preset row {preset.NameA} / {preset.NameB} / {preset.NameC} was not added to the setup, a row there already uses one of these names.");
            }
            else
            {
                Pairs.Add(preset);
            }
        }
        Presets = CurrentPresets;
    }

    /// <summary>Pic box status labels (starting set, changed in Setup).</summary>
    public List<PicBoxLabel> PicBoxLabels = [new() { Word = "to do", Colour = "#2f5f9e" }, new() { Word = "hard", Colour = "#9a6a1c" }, new() { Word = "done", Colour = "#3d7a2e" }];

    /// <summary>Pic box model nicknames.</summary>
    public List<ModelNick> ModelNicks = [];

    /// <summary>MoviePanel: the folder this Swarm's output is archived to (it holds raw and Starred as the output folder does). Empty: none.</summary>
    public string FilmArchive = "";

    /// <summary>Path of the settings file.</summary>
    public static string FilePath => Utilities.CombinePathWithAbsolute(Program.DataDir, "Toolbox.json");

    /// <summary>Lists in the file replace the defaults instead of being added to them.</summary>
    public static readonly JsonSerializerSettings JsonSettings = new() { ObjectCreationHandling = ObjectCreationHandling.Replace };

    /// <summary>Lock for loading/saving.</summary>
    public static readonly object Lock = new();

    /// <summary>Cached instance, replaced on save.</summary>
    private static volatile ToolboxSettings Cached = null;

    /// <summary>Returns the current settings (loaded once, then cached).</summary>
    public static ToolboxSettings Get()
    {
        ToolboxSettings cached = Cached;
        if (cached is not null)
        {
            return cached;
        }
        lock (Lock)
        {
            if (Cached is not null)
            {
                return Cached;
            }
            ToolboxSettings loaded = new() { Presets = CurrentPresets };
            bool fromFile = false;
            try
            {
                if (File.Exists(FilePath))
                {
                    loaded = JsonConvert.DeserializeObject<ToolboxSettings>(File.ReadAllText(FilePath), JsonSettings) ?? new() { Presets = CurrentPresets };
                    fromFile = true;
                }
            }
            catch (Exception ex)
            {
                Logs.Error($"Toolbox: could not read {FilePath}, using defaults: {ex.Message}");
                loaded = new() { Presets = CurrentPresets };
            }
            loaded.Normalize();
            Cached = loaded;
            // a setup from before a preset row existed gets it once; a file that could not be read is left as it is
            if (fromFile && loaded.Presets < CurrentPresets)
            {
                loaded.AddPresets();
                try
                {
                    loaded.Save();
                }
                catch (Exception ex)
                {
                    Logs.Error($"Toolbox: the new preset row is in use, but could not be saved to {FilePath}: {ex.Message}");
                }
            }
            return loaded;
        }
    }

    /// <summary>Settings from the browser's JSON.</summary>
    public static ToolboxSettings FromJson(JObject json)
    {
        ToolboxSettings result = new()
        {
            RestartButton = json.Value<bool?>("restart_button") ?? true,
            Keys = json.Value<bool?>("keys") ?? false,
            PromptEdit = json.Value<bool?>("prompt_edit") ?? true,
            PromptEditCopy = json.Value<bool?>("prompt_edit_copy") ?? true,
            BracketCheck = json.Value<bool?>("bracket_check") ?? true,
            LockPreviewsBar = json.Value<bool?>("lock_previews_bar") ?? true,
            DeleteFallback = json.Value<bool?>("delete_fallback") ?? true,
            StopRestore = json.Value<bool?>("stop_restore") ?? true,
            PairsOn = json.Value<bool?>("pairs_on") ?? true,
            ColoursOn = json.Value<bool?>("colours_on") ?? true,
            Presets = CurrentPresets, // the setup the browser got had them already
            FilmArchive = json.Value<string>("film_archive") ?? "",
            Pairs = []
        };
        if (json["picbox_labels"] is JArray labels)
        {
            result.PicBoxLabels = [.. labels.Select(l => new PicBoxLabel() { Word = $"{l["word"]}", Colour = $"{l["colour"]}" })];
        }
        if (json["model_nicks"] is JArray nicks)
        {
            result.ModelNicks = [.. nicks.Select(n => new ModelNick() { Model = $"{n["model"]}", Nick = $"{n["nick"]}" })];
        }
        if (json["pairs"] is JArray pairs)
        {
            foreach (JToken pair in pairs)
            {
                result.Pairs.Add(new VarPair()
                {
                    NameA = $"{pair["name_a"]}",
                    TextA = $"{pair["text_a"]}",
                    NameB = $"{pair["name_b"]}",
                    TextB = $"{pair["text_b"]}",
                    NameC = $"{pair["name_c"]}",
                    On = (bool?)pair["on"] ?? true,
                    Own = (bool?)pair["own"] ?? false
                });
            }
        }
        result.Normalize();
        return result;
    }

    /// <summary>Trims the pairs and drops rows that are completely empty.</summary>
    public void Normalize()
    {
        Pairs ??= [];
        foreach (VarPair pair in Pairs)
        {
            pair.NameA = (pair.NameA ?? "").Trim();
            pair.NameB = (pair.NameB ?? "").Trim();
            pair.TextA = (pair.TextA ?? "").Trim();
            pair.TextB = (pair.TextB ?? "").Trim();
            pair.NameC = (pair.NameC ?? "").Trim();
        }
        Pairs = [.. Pairs.Where(p => p.NameA.Length + p.NameB.Length + p.TextA.Length + p.TextB.Length + p.NameC.Length > 0)];
        PicBoxLabels ??= [];
        foreach (PicBoxLabel label in PicBoxLabels)
        {
            label.Word = (label.Word ?? "").Trim();
            label.Colour = (label.Colour ?? "").Trim();
        }
        PicBoxLabels = [.. PicBoxLabels.Where(l => l.Word.Length > 0)];
        ModelNicks ??= [];
        foreach (ModelNick nick in ModelNicks)
        {
            nick.Model = (nick.Model ?? "").Trim();
            nick.Nick = (nick.Nick ?? "").Trim();
        }
        ModelNicks = [.. ModelNicks.Where(n => n.Model.Length > 0 && n.Nick.Length > 0)];
        FilmArchive = (FilmArchive ?? "").Trim().Trim('"').TrimEnd('\\', '/');
    }

    /// <summary>Null when the pairs are usable, else what is wrong.</summary>
    public string Check()
    {
        HashSet<string> words = [];
        foreach (PicBoxLabel label in PicBoxLabels)
        {
            if (!words.Add(label.Word.ToLowerInvariant()))
            {
                return $"Toolbox: the status label '{label.Word}' is there twice.";
            }
            if (!System.Text.RegularExpressions.Regex.IsMatch(label.Colour, "^#[0-9a-fA-F]{6}$"))
            {
                return $"Toolbox: the colour of '{label.Word}' must look like #2f5f9e.";
            }
        }
        HashSet<string> names = new(StringComparer.OrdinalIgnoreCase); // capitals do not count when a variable is looked up
        foreach (VarPair pair in Pairs)
        {
            foreach (string name in new[] { pair.NameA, pair.NameB, pair.NameC })
            {
                if (name.Length == 0)
                {
                    if (ReferenceEquals(name, pair.NameC))
                    {
                        continue; // the third variable is optional
                    }
                    return "Toolbox: every pair needs its first two variable names.";
                }
                if (name.IndexOfAny(['<', '>', ':', '[', ']', ',']) >= 0)
                {
                    return $"Toolbox: the variable name '{name}' can't contain < > : [ ] or a comma.";
                }
                if (Toolbox.ColourNames.Contains(name, StringComparer.OrdinalIgnoreCase))
                {
                    return $"Toolbox: '{name}' is the colour variable - pick another name for the pair.";
                }
                if (!names.Add(name))
                {
                    return $"Toolbox: the variable name '{name}' is used twice (capitals do not count).";
                }
            }
        }
        return null;
    }

    /// <summary>Saves the settings and makes them the current ones.</summary>
    public void Save()
    {
        Normalize();
        lock (Lock)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(FilePath)));
            string temp = FilePath + ".tmp";
            File.WriteAllText(temp, JsonConvert.SerializeObject(this, Formatting.Indented));
            File.Move(temp, FilePath, true);
            Cached = this;
        }
    }

    /// <summary>The settings for the browser.</summary>
    public JObject ToJson()
    {
        return new JObject()
        {
            ["restart_button"] = RestartButton,
            ["keys"] = Keys,
            ["prompt_edit"] = PromptEdit,
            ["prompt_edit_copy"] = PromptEditCopy,
            ["bracket_check"] = BracketCheck,
            ["lock_previews_bar"] = LockPreviewsBar,
            ["delete_fallback"] = DeleteFallback,
            ["stop_restore"] = StopRestore,
            ["pairs_on"] = PairsOn,
            ["colours_on"] = ColoursOn,
            ["pairs"] = new JArray(Pairs.Select(p => new JObject() { ["name_a"] = p.NameA, ["text_a"] = p.TextA, ["name_b"] = p.NameB, ["text_b"] = p.TextB, ["name_c"] = p.NameC, ["on"] = p.On, ["own"] = p.Own })),
            ["picbox_labels"] = new JArray(PicBoxLabels.Select(l => new JObject() { ["word"] = l.Word, ["colour"] = l.Colour })),
            ["model_nicks"] = new JArray(ModelNicks.Select(n => new JObject() { ["model"] = n.Model, ["nick"] = n.Nick })),
            ["film_archive"] = FilmArchive
        };
    }
}
