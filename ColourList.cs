namespace ToolboxExtension;

/// <summary>One main colour and the colours that go with it.</summary>
public record ColourEntry(string Main, string[] Companions);

/// <summary>Reads colours.txt: one main colour per line, "Name: combines with a, b, c.". No SwarmUI parts, so it can be tested alone.</summary>
public static class ColourList
{
    /// <summary>Parses the file's lines. Lines that are empty, start with '#', or have no "combines with" list are skipped.</summary>
    public static List<ColourEntry> Parse(IEnumerable<string> lines)
    {
        List<ColourEntry> result = [];
        foreach (string rawLine in lines)
        {
            string line = rawLine.Trim();
            if (line.Length == 0 || line.StartsWith('#'))
            {
                continue;
            }
            int colon = line.IndexOf(':');
            if (colon <= 0)
            {
                continue;
            }
            string main = Clean(line[..colon]);
            string rest = line[(colon + 1)..].Trim();
            const string marker = "combines with";
            int at = rest.IndexOf(marker, StringComparison.OrdinalIgnoreCase);
            if (at < 0 || main.Length == 0)
            {
                continue;
            }
            string[] companions = [.. rest[(at + marker.Length)..].TrimEnd('.', ' ').Split(',').Select(Clean).Where(c => c.Length > 0).Distinct()];
            if (companions.Length == 0)
            {
                continue;
            }
            result.Add(new ColourEntry(main, companions));
        }
        return result;
    }

    /// <summary>Lower case, without a part in brackets, a leading "and"/"or", or surrounding spaces.</summary>
    public static string Clean(string name)
    {
        string text = name.Trim();
        int bracket = text.IndexOf('(');
        if (bracket >= 0)
        {
            text = text[..bracket].Trim();
        }
        text = text.ToLowerInvariant();
        foreach (string word in new[] { "and ", "or " })
        {
            if (text.StartsWith(word))
            {
                text = text[word.Length..].Trim();
            }
        }
        return text.Trim();
    }

    /// <summary>Picks c1 (a main colour) and c2 (one of its companions) with the given random source, in that order.</summary>
    public static (string C1, string C2) Pick(List<ColourEntry> colours, Random random)
    {
        ColourEntry main = colours[random.Next(colours.Count)];
        return (main.Main, main.Companions[random.Next(main.Companions.Length)]);
    }
}
