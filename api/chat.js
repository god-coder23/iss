export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const token = process.env.HF_API_TOKEN || process.env.VITE_AI_TOKEN;
  const { question, dashboardContext } = req.body ?? {};

  if (!question || !dashboardContext) {
    return res.status(400).json({ error: "Missing question or dashboardContext" });
  }

  if (!token) {
    return res.status(500).json({ error: "Missing Hugging Face token" });
  }

  try {
    const response = await fetch("https://router.huggingface.co/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "mistralai/Mistral-7B-Instruct-v0.2:featherless-ai",
        messages: [
          {
            role: "system",
            content:
              "You are a dashboard assistant. Use only the provided dashboard context. If the answer is not in the context, say the dashboard does not contain that information.",
          },
          {
            role: "user",
            content: `Dashboard context:\n${dashboardContext}\n\nQuestion: ${question}`,
          },
        ],
        temperature: 0.2,
        max_tokens: 140,
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({
        error: data?.error || "Inference request failed",
      });
    }

    const answer =
      data?.choices?.[0]?.message?.content ||
      data?.choices?.[0]?.delta?.content ||
      data?.answer ||
      "";

    return res.status(200).json({ answer });
  } catch (error) {
    return res.status(500).json({
      error: error.message || "Unexpected chat error",
    });
  }
}
