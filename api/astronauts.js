export default async function handler(_req, res) {
  try {
    const primary = await fetch("https://ll.thespacedevs.com/2.3.0/astronaut/?in_space=true&limit=20");
    if (primary.ok) {
      const data = await primary.json();
      return res.status(200).json({
        total: data.count ?? data.results?.length ?? 0,
        names: (data.results ?? []).map((person) => person.name),
      });
    }
  } catch {
    // Try fallback below.
  }

  try {
    const fallback = await fetch("http://api.open-notify.org/astros.json");
    const data = await fallback.json();
    return res.status(200).json({
      total: data.number ?? data.people?.length ?? 0,
      names: (data.people ?? []).map((person) => person.name),
    });
  } catch (error) {
    return res.status(500).json({
      error: error.message || "Could not fetch astronauts",
    });
  }
}
