import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(payload));
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function devApiPlugin(env) {
  return {
    name: "dev-api-plugin",
    configureServer(server) {
      server.middlewares.use("/api/iss", async (_req, res) => {
        try {
          const primary = await fetch("https://api.wheretheiss.at/v1/satellites/25544");
          if (primary.ok) {
            const data = await primary.json();
            return sendJson(res, 200, {
              latitude: Number(data.latitude),
              longitude: Number(data.longitude),
              timestamp: Number(data.timestamp),
            });
          }
        } catch {
          // Fall through to fallback source.
        }

        try {
          const fallback = await fetch("http://api.open-notify.org/iss-now.json");
          const data = await fallback.json();
          return sendJson(res, 200, {
            latitude: Number(data.iss_position.latitude),
            longitude: Number(data.iss_position.longitude),
            timestamp: Number(data.timestamp),
          });
        } catch (error) {
          return sendJson(res, 500, {
            error: error.message || "Could not fetch ISS position",
          });
        }
      });

      server.middlewares.use("/api/astronauts", async (_req, res) => {
        try {
          const primary = await fetch("https://ll.thespacedevs.com/2.3.0/astronaut/?in_space=true&limit=20");
          if (primary.ok) {
            const data = await primary.json();
            return sendJson(res, 200, {
              total: data.count ?? data.results?.length ?? 0,
              names: (data.results ?? []).map((person) => person.name),
            });
          }
        } catch {
          // Fall through to fallback source.
        }

        try {
          const fallback = await fetch("http://api.open-notify.org/astros.json");
          const data = await fallback.json();
          return sendJson(res, 200, {
            total: data.number ?? data.people?.length ?? 0,
            names: (data.people ?? []).map((person) => person.name),
          });
        } catch (error) {
          return sendJson(res, 500, {
            error: error.message || "Could not fetch astronauts",
          });
        }
      });

      server.middlewares.use("/api/chat", async (req, res) => {
        if (req.method !== "POST") {
          return sendJson(res, 405, { error: "Method not allowed" });
        }

        const token = env.HF_API_TOKEN || env.VITE_AI_TOKEN;
        if (!token) {
          return sendJson(res, 500, { error: "Missing Hugging Face token" });
        }

        try {
          const body = await readRequestBody(req);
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
                  content: `Dashboard context:\n${body.dashboardContext}\n\nQuestion: ${body.question}`,
                },
              ],
              temperature: 0.2,
              max_tokens: 140,
            }),
          });

          const data = await response.json();
          if (!response.ok) {
            return sendJson(res, response.status, {
              error: data?.error || "Inference request failed",
            });
          }

          const answer =
            data?.choices?.[0]?.message?.content ||
            data?.choices?.[0]?.delta?.content ||
            data?.answer ||
            "";

          return sendJson(res, 200, { answer });
        } catch (error) {
          return sendJson(res, 500, {
            error: error.message || "Unexpected chat error",
          });
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");

  return {
    plugins: [react(), devApiPlugin(env)],
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            react: ["react", "react-dom"],
            maps: ["leaflet", "react-leaflet"],
            charts: ["recharts"],
          },
        },
      },
    },
  };
});
