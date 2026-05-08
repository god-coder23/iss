import { useEffect, useMemo, useRef, useState } from "react";
import {
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { MapContainer, Marker, Polyline, TileLayer, Tooltip } from "react-leaflet";
import L from "leaflet";

const ISS_POLL_MS = 15000;
const NEWS_CACHE_MS = 15 * 60 * 1000;
const MAX_PATH_POINTS = 15;
const MAX_SPEED_POINTS = 30;
const MAX_MESSAGES = 30;
const STORAGE_KEYS = {
  theme: "dashboard-theme",
  messages: "dashboard-chat-messages",
};

const CATEGORY_CONFIG = [
  { id: "technology", label: "Technology", keyword: "technology", color: "#ff7a18" },
  { id: "science", label: "Science", keyword: "science", color: "#1d9bf0" },
];

const pieColors = CATEGORY_CONFIG.map((item) => item.color);

const issMarker = L.divIcon({
  className: "iss-marker",
  html: '<div class="iss-marker__core">ISS</div>',
  iconSize: [44, 44],
  iconAnchor: [22, 22],
});

function readStorage(key, fallback) {
  if (typeof window === "undefined") {
    return fallback;
  }

  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(key, JSON.stringify(value));
}

function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusKm * c;
}

function formatSpeed(speed) {
  return `${Math.round(speed).toLocaleString()} km/h`;
}

function formatDate(dateInput) {
  if (!dateInput) {
    return "Unknown";
  }

  return new Date(dateInput).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`Request failed with status ${response.status}`);
  }
  return response.json();
}

async function fetchJsonIfAvailable(url, options) {
  const response = await fetch(url, options);
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Request failed with status ${response.status}`);
  }
  return response.json();
}

async function reverseGeocode(latitude, longitude) {
  try {
    const url = new URL("https://nominatim.openstreetmap.org/reverse");
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("lat", latitude);
    url.searchParams.set("lon", longitude);
    url.searchParams.set("zoom", "3");
    url.searchParams.set("addressdetails", "1");

    const data = await fetchJson(url.toString(), {
      headers: {
        Accept: "application/json",
      },
    });

    const address = data.address ?? {};
    return (
      address.city ||
      address.town ||
      address.state ||
      address.country ||
      data.name ||
      "Over the ocean"
    );
  } catch {
    return "Over the ocean";
  }
}

async function fetchIssSnapshot(previousPoint) {
  let point;

  try {
    const apiPoint = await fetchJsonIfAvailable("/api/iss");
    if (apiPoint?.latitude && apiPoint?.longitude) {
      point = {
        latitude: Number(apiPoint.latitude),
        longitude: Number(apiPoint.longitude),
        timestamp: new Date((apiPoint.timestamp ?? Date.now() / 1000) * 1000).toISOString(),
      };
    }
  } catch {
    point = null;
  }

  if (!point) {
    const data = await fetchJson("https://api.wheretheiss.at/v1/satellites/25544");
    point = {
      latitude: Number(data.latitude),
      longitude: Number(data.longitude),
      timestamp: new Date(data.timestamp * 1000).toISOString(),
    };
  }

  const locationName = await reverseGeocode(point.latitude, point.longitude);
  let speed = 0;

  if (previousPoint) {
    const previousTime = new Date(previousPoint.timestamp).getTime();
    const currentTime = new Date(point.timestamp).getTime();
    const hoursElapsed = (currentTime - previousTime) / (1000 * 60 * 60);
    if (hoursElapsed > 0) {
      const distance = haversineDistanceKm(
        previousPoint.latitude,
        previousPoint.longitude,
        point.latitude,
        point.longitude,
      );
      speed = distance / hoursElapsed;
    }
  }

  return {
    ...point,
    speed,
    locationName,
  };
}

async function fetchAstronauts() {
  try {
    const apiData = await fetchJsonIfAvailable("/api/astronauts");
    if (apiData?.names) {
      return {
        total: apiData.total ?? apiData.names.length,
        names: apiData.names,
      };
    }
  } catch {
    // Fall through to direct browser fetches.
  }

  try {
    const astronauts = await fetchJson(
      "https://ll.thespacedevs.com/2.3.0/astronaut/?in_space=true&limit=20",
    );

    return {
      total: astronauts.count ?? astronauts.results?.length ?? 0,
      names: (astronauts.results ?? []).map((person) => person.name),
    };
  } catch {
    const openNotify = await fetchJson("http://api.open-notify.org/astros.json");
    return {
      total: openNotify.number ?? openNotify.people?.length ?? 0,
      names: (openNotify.people ?? []).map((person) => person.name),
    };
  }
}

function normalizeArticle(article, categoryId, fallbackIndex = 0) {
  return {
    id: article.uri || article.id || article.url || `${categoryId}-${fallbackIndex}`,
    title: article.title || "Untitled article",
    source:
      article.source?.title ||
      article.source?.name ||
      article.newsProvider ||
      article.newsSite ||
      "Unknown source",
    author:
      article.authors?.[0]?.name ||
      article.author ||
      article.byline ||
      "Unknown author",
    date:
      article.dateTimePub ||
      article.pubDate ||
      article.publishedAt ||
      article.updated_at ||
      new Date().toISOString(),
    image:
      article.image ||
      article.imageUrl ||
      article.urlToImage ||
      article.image_url ||
      "",
    description:
      article.body?.slice(0, 180) ||
      article.summary ||
      article.description ||
      article.snippet ||
      "No description available.",
    url: article.url || article.link || "#",
    category: categoryId,
  };
}

async function fetchFreeNews(category, searchTerm = "") {
  if (category.id === "technology") {
    const url = new URL("https://hn.algolia.com/api/v1/search_by_date");
    url.searchParams.set("tags", "story");
    url.searchParams.set("hitsPerPage", "5");
    url.searchParams.set("query", searchTerm || category.keyword);

    const data = await fetchJson(url.toString());
    const results = data.hits ?? [];
    return results.map((article, index) =>
      normalizeArticle(
        {
          id: article.objectID,
          title: article.title,
          source: {
            title: article.author ? `Hacker News by ${article.author}` : "Hacker News",
          },
          author: article.author,
          publishedAt: article.created_at,
          description: article.story_text || article.comment_text || article._highlightResult?.title?.value,
          url: article.url || `https://news.ycombinator.com/item?id=${article.objectID}`,
        },
        category.id,
        index,
      ),
    );
  }

  const url = new URL("https://api.spaceflightnewsapi.net/v4/articles/");
  url.searchParams.set("limit", "5");
  if (searchTerm) {
    url.searchParams.set("search", searchTerm);
  }

  const data = await fetchJson(url.toString());
  const results = data.results ?? [];
  return results.map((article, index) => normalizeArticle(article, category.id, index));
}

async function fetchNewsCategory(category, searchTerm = "") {
  const cacheKey = `news-cache-${category.id}-${searchTerm || "default"}`;
  const cached = readStorage(cacheKey, null);
  if (cached && Date.now() - cached.timestamp < NEWS_CACHE_MS) {
    return cached.articles;
  }

  const articles = await fetchFreeNews(category, searchTerm);

  writeStorage(cacheKey, { timestamp: Date.now(), articles });
  return articles;
}

function buildDashboardContext(issState, astronautState, newsState) {
  const latestArticles = Object.values(newsState.byCategory)
    .flat()
    .slice(0, 10)
    .map(
      (article, index) =>
        `${index + 1}. [${article.category}] ${article.title} | ${article.source} | ${formatDate(article.date)}`,
    )
    .join("\n");

  const latestPosition = issState.positions.at(-1);
  return `
ISS current latitude: ${latestPosition?.latitude ?? "Unknown"}
ISS current longitude: ${latestPosition?.longitude ?? "Unknown"}
ISS speed: ${latestPosition ? `${Math.round(latestPosition.speed)} km/h` : "Unknown"}
ISS nearest place: ${latestPosition?.locationName ?? "Unknown"}
Tracked positions count: ${issState.positions.length}
Astronauts in space: ${astronautState.total}
Astronaut names: ${astronautState.names.join(", ") || "Unknown"}
News article count: ${Object.values(newsState.byCategory).flat().length}
Articles:
${latestArticles || "No articles available"}
`.trim();
}

function getTopArticles(newsState, limit = 10) {
  return Object.values(newsState.byCategory)
    .flat()
    .sort((left, right) => new Date(right.date).getTime() - new Date(left.date).getTime())
    .slice(0, limit);
}

function answerFromLocalData(question, issState, astronautState, newsState) {
  const normalized = question.toLowerCase();
  const latestPosition = issState.positions.at(-1);
  const articles = getTopArticles(newsState, 10);
  const technologyArticles = articles.filter((article) => article.category === "technology");
  const scienceArticles = articles.filter((article) => article.category === "science");
  const latestArticle = articles[0];

  if (issState.loading && !latestPosition) {
    return "ISS data is still loading. Please wait a few seconds and ask again.";
  }

  if (issState.error && !latestPosition) {
    return `The dashboard could not load ISS data yet. Current error: ${issState.error}`;
  }

  if (normalized.includes("speed")) {
    return latestPosition
      ? `The ISS is currently moving at about ${formatSpeed(latestPosition.speed)}.`
      : "I do not have ISS speed data yet.";
  }

  if (
    normalized.includes("iss") &&
    (normalized.includes("where") || normalized.includes("location") || normalized.includes("latitude"))
  ) {
    return latestPosition
      ? `The ISS is near ${latestPosition.locationName} at latitude ${latestPosition.latitude.toFixed(2)} and longitude ${latestPosition.longitude.toFixed(2)}.`
      : "I do not have the current ISS location yet.";
  }

  if (normalized.includes("people") || normalized.includes("astronaut")) {
    return astronautState.total
      ? `${astronautState.total} people are currently in space: ${astronautState.names.join(", ")}.`
      : "I do not have astronaut data right now.";
  }

  if (normalized.includes("tracked position") || normalized.includes("path")) {
    return `The dashboard is currently storing ${issState.positions.length} recent ISS positions for the live trajectory path.`;
  }

  if (normalized.includes("nearest") || normalized.includes("place") || normalized.includes("ocean")) {
    return latestPosition
      ? `The ISS is currently nearest to ${latestPosition.locationName}.`
      : "I do not have the nearest-place data yet.";
  }

  if (normalized.includes("how many article") || normalized.includes("number of article")) {
    return `There are ${articles.length} articles loaded in the dashboard.`;
  }

  if (normalized.includes("technology")) {
    if (!technologyArticles.length) {
      return "I do not have technology articles loaded right now.";
    }

    return `Technology headlines loaded right now: ${technologyArticles
      .slice(0, 3)
      .map((article) => article.title)
      .join("; ")}.`;
  }

  if (normalized.includes("science")) {
    if (!scienceArticles.length) {
      return "I do not have science articles loaded right now.";
    }

    return `Science headlines loaded right now: ${scienceArticles
      .slice(0, 3)
      .map((article) => article.title)
      .join("; ")}.`;
  }

  if (normalized.includes("latest article") || normalized.includes("top article") || normalized.includes("headline")) {
    return latestArticle
      ? `The latest loaded article is "${latestArticle.title}" from ${latestArticle.source}.`
      : "I do not have any loaded articles yet.";
  }

  if (normalized.includes("summary") || normalized.includes("news")) {
    if (!articles.length) {
      return "I do not have any news articles loaded yet.";
    }

    const lines = articles
      .slice(0, 4)
      .map((article) => `${article.title} from ${article.source}`)
      .join("; ");
    return `Here are the latest dashboard headlines: ${lines}.`;
  }

  return "I can only answer using the ISS and news data currently loaded in this dashboard.";
}

async function askGroundedModel(question, dashboardContext, fallbackAnswer) {
  try {
    const serverAnswer = await fetchJsonIfAvailable("/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        question,
        dashboardContext,
      }),
    });

    if (serverAnswer?.answer) {
      return serverAnswer.answer.trim();
    }
  } catch {
    // Fall through to browser-side inference.
  }

  const token = import.meta.env.VITE_AI_TOKEN;
  if (!token) {
    return fallbackAnswer;
  }

  try {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 12000);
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
      signal: controller.signal,
    });
    window.clearTimeout(timeoutId);

    if (!response.ok) {
      const errorPayload = await response.json().catch(() => null);
      throw new Error(errorPayload?.error || "Inference request failed");
    }

    const data = await response.json();
    const generated =
      data?.choices?.[0]?.message?.content ||
      data?.choices?.[0]?.delta?.content ||
      data?.answer ||
      data?.error ||
      fallbackAnswer;
    return typeof generated === "string" ? generated.trim() : fallbackAnswer;
  } catch {
    return fallbackAnswer;
  }
}

function StatCard({ label, value, detail, actionLabel, onAction }) {
  return (
    <article className="stat-card">
      <div className="stat-card__header">
        <p>{label}</p>
        {actionLabel && onAction ? (
          <button className="ghost-button" onClick={onAction}>
            {actionLabel}
          </button>
        ) : null}
      </div>
      <h3>{value}</h3>
      <span>{detail}</span>
    </article>
  );
}

function LoadingCard({ lines = 3 }) {
  return (
    <div className="loading-card">
      {Array.from({ length: lines }).map((_, index) => (
        <div key={index} className="skeleton-line" />
      ))}
    </div>
  );
}

function Toasts({ toasts, onDismiss }) {
  return (
    <div className="toast-stack">
      {toasts.map((toast) => (
        <button
          key={toast.id}
          className={`toast toast--${toast.type}`}
          onClick={() => onDismiss(toast.id)}
        >
          {toast.message}
        </button>
      ))}
    </div>
  );
}

export default function App() {
  const [theme, setTheme] = useState(() => readStorage(STORAGE_KEYS.theme, "dark"));
  const [issState, setIssState] = useState({
    positions: [],
    speedHistory: [],
    loading: true,
    error: "",
  });
  const [astronautState, setAstronautState] = useState({
    total: 0,
    names: [],
    loading: true,
    error: "",
  });
  const [newsState, setNewsState] = useState({
    byCategory: {},
    loading: true,
    error: "",
  });
  const [sortBy, setSortBy] = useState("date");
  const [searchTerm, setSearchTerm] = useState("");
  const [activeCategoryFilter, setActiveCategoryFilter] = useState("all");
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [chatTyping, setChatTyping] = useState(false);
  const [messages, setMessages] = useState(() =>
    readStorage(STORAGE_KEYS.messages, [
      {
        id: "welcome",
        role: "assistant",
        text: "Ask about ISS position, speed, astronauts, tracked path, or the loaded news articles.",
      },
    ]),
  );
  const [toasts, setToasts] = useState([]);
  const toastId = useRef(0);
  const latestPositionRef = useRef(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    writeStorage(STORAGE_KEYS.theme, theme);
  }, [theme]);

  useEffect(() => {
    latestPositionRef.current = issState.positions.at(-1) ?? null;
  }, [issState.positions]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.messages, messages.slice(-MAX_MESSAGES));
  }, [messages]);

  function pushToast(message, type = "info") {
    const id = `${Date.now()}-${toastId.current++}`;
    setToasts((current) => [...current, { id, message, type }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 3200);
  }

  async function refreshIss(showToast = false) {
    setIssState((current) => ({ ...current, loading: current.positions.length === 0, error: "" }));
    try {
      const snapshot = await fetchIssSnapshot(latestPositionRef.current);
      setIssState((current) => {
        const positions = [...current.positions, snapshot].slice(-MAX_PATH_POINTS);
        const speedHistory = [
          ...current.speedHistory,
          {
            time: new Date(snapshot.timestamp).toLocaleTimeString("en-IN", {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            }),
            speed: Number(snapshot.speed.toFixed(2)),
          },
        ].slice(-MAX_SPEED_POINTS);

        return {
          positions,
          speedHistory,
          loading: false,
          error: "",
        };
      });

      if (showToast) {
        pushToast("ISS location refreshed.");
      }
    } catch (error) {
      setIssState((current) => ({
        ...current,
        loading: false,
        error: error.message || "Failed to load ISS data.",
      }));
      if (showToast) {
        pushToast("Could not refresh ISS data.", "error");
      }
    }
  }

  async function refreshAstronauts() {
    setAstronautState((current) => ({ ...current, loading: true, error: "" }));
    try {
      const astronauts = await fetchAstronauts();
      setAstronautState({
        ...astronauts,
        loading: false,
        error: "",
      });
    } catch (error) {
      setAstronautState((current) => ({
        ...current,
        loading: false,
        error: error.message || "Failed to load astronaut data.",
      }));
    }
  }

  async function refreshNews(categoryId = "all", showToast = false) {
    setNewsState((current) => ({ ...current, loading: true, error: "" }));

    try {
      const targets =
        categoryId === "all"
          ? CATEGORY_CONFIG
          : CATEGORY_CONFIG.filter((item) => item.id === categoryId);
      const responses = await Promise.all(
        targets.map(async (category) => ({
          categoryId: category.id,
          articles: await fetchNewsCategory(category, searchTerm),
        })),
      );

      setNewsState((current) => {
        const byCategory = { ...current.byCategory };
        responses.forEach((entry) => {
          byCategory[entry.categoryId] = entry.articles;
        });
        return {
          byCategory,
          loading: false,
          error: "",
        };
      });

      if (showToast) {
        pushToast(
          categoryId === "all" ? "News refreshed for all categories." : "Category refreshed.",
        );
      }
    } catch (error) {
      setNewsState((current) => ({
        ...current,
        loading: false,
        error: error.message || "Failed to load news.",
      }));
      if (showToast) {
        pushToast("Could not refresh news.", "error");
      }
    }
  }

  useEffect(() => {
    refreshIss();
    refreshAstronauts();
    refreshNews();

    const interval = window.setInterval(() => {
      refreshIss();
    }, ISS_POLL_MS);

    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      refreshNews();
    }, 450);
    return () => window.clearTimeout(handle);
  }, [searchTerm]);

  const latestPosition = issState.positions.at(-1);

  const filteredArticles = useMemo(() => {
    let articles = Object.entries(newsState.byCategory).flatMap(([categoryId, categoryArticles]) =>
      (categoryArticles ?? []).map((article) => ({ ...article, category: categoryId })),
    );

    if (activeCategoryFilter !== "all") {
      articles = articles.filter((article) => article.category === activeCategoryFilter);
    }

    if (searchTerm.trim()) {
      const query = searchTerm.toLowerCase();
      articles = articles.filter(
        (article) =>
          article.title.toLowerCase().includes(query) ||
          article.description.toLowerCase().includes(query) ||
          article.source.toLowerCase().includes(query),
      );
    }

    return [...articles].sort((left, right) => {
      if (sortBy === "source") {
        return left.source.localeCompare(right.source);
      }
      return new Date(right.date).getTime() - new Date(left.date).getTime();
    });
  }, [activeCategoryFilter, newsState.byCategory, searchTerm, sortBy]);

  const categoryCounts = useMemo(
    () =>
      CATEGORY_CONFIG.map((category) => ({
        name: category.label,
        id: category.id,
        value: newsState.byCategory[category.id]?.length ?? 0,
      })),
    [newsState.byCategory],
  );

  async function handleChatSubmit(event) {
    event.preventDefault();
    const question = chatInput.trim();
    if (!question) {
      return;
    }

    const userMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      text: question,
    };
    const trimmedMessages = [...messages, userMessage].slice(-MAX_MESSAGES);
    setMessages(trimmedMessages);
    setChatInput("");
    setChatTyping(true);

    const fallbackAnswer = answerFromLocalData(question, issState, astronautState, newsState);
    const dashboardContext = buildDashboardContext(issState, astronautState, newsState);
    const modelAnswer = await askGroundedModel(question, dashboardContext, fallbackAnswer);

    setMessages((current) =>
      [
        ...current,
        {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          text: modelAnswer,
        },
      ].slice(-MAX_MESSAGES),
    );
    setChatTyping(false);
  }

  function clearChat() {
    const welcome = {
      id: `assistant-${Date.now()}`,
      role: "assistant",
      text: "Chat cleared. Ask about the ISS or the loaded news articles.",
    };
    setMessages([welcome]);
    pushToast("Chat history cleared.");
  }

  return (
    <div className="app-shell">
      <header className="hero">
        <div>
          <p className="eyebrow">NSTP'25-CS+AIML</p>
          <h1>Real-Time ISS and News Dashboard</h1>
          <p className="hero-copy">
            Live ISS tracking, category-based news monitoring, and a grounded chatbot
            powered by dashboard data only.
          </p>
        </div>
        <div className="hero-actions">
          <button
            className="primary-button"
            onClick={() => setTheme((current) => (current === "dark" ? "light" : "dark"))}
          >
            Switch to {theme === "dark" ? "Light" : "Dark"} Mode
          </button>
          <button className="secondary-button" onClick={() => refreshNews("all", true)}>
            Refresh News
          </button>
        </div>
      </header>

      <main className="dashboard">
        <section className="stats-grid">
          <StatCard
            label="ISS Coordinates"
            value={
              latestPosition
                ? `${latestPosition.latitude.toFixed(2)}, ${latestPosition.longitude.toFixed(2)}`
                : "Loading..."
            }
            detail={latestPosition ? formatDate(latestPosition.timestamp) : "Waiting for first fix"}
            actionLabel="Refresh"
            onAction={() => refreshIss(true)}
          />
          <StatCard
            label="Current ISS Speed"
            value={latestPosition ? formatSpeed(latestPosition.speed) : "Loading..."}
            detail="Calculated with the Haversine formula"
          />
          <StatCard
            label="Nearest Place"
            value={latestPosition?.locationName || "Loading..."}
            detail={`${issState.positions.length} tracked positions`}
          />
          <StatCard
            label="People in Space"
            value={astronautState.loading ? "Loading..." : astronautState.total}
            detail={astronautState.names.slice(0, 3).join(", ") || "Astronaut list pending"}
            actionLabel="Reload"
            onAction={refreshAstronauts}
          />
        </section>

        <section className="panel-grid">
          <article className="panel panel--map">
            <div className="panel__header">
              <div>
                <p className="panel__eyebrow">Live Orbit</p>
                <h2>ISS Map and Trajectory</h2>
              </div>
              {issState.error ? (
                <button className="ghost-button" onClick={() => refreshIss(true)}>
                  Retry
                </button>
              ) : null}
            </div>
            {issState.loading && !latestPosition ? (
              <LoadingCard lines={6} />
            ) : issState.error ? (
              <div className="error-card">
                <p>{issState.error}</p>
                <button className="primary-button" onClick={() => refreshIss(true)}>
                  Retry ISS Fetch
                </button>
              </div>
            ) : latestPosition ? (
              <div className="map-wrap">
                <MapContainer
                  key={latestPosition.timestamp}
                  center={[latestPosition.latitude, latestPosition.longitude]}
                  zoom={3}
                  scrollWheelZoom
                  className="map"
                >
                  <TileLayer
                    attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                    url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                  />
                  <Marker
                    position={[latestPosition.latitude, latestPosition.longitude]}
                    icon={issMarker}
                  >
                    <Tooltip direction="top" offset={[0, -18]} opacity={1} permanent={false}>
                      <div>
                        <strong>ISS</strong>
                        <br />
                        {latestPosition.latitude.toFixed(2)}, {latestPosition.longitude.toFixed(2)}
                        <br />
                        {latestPosition.locationName}
                      </div>
                    </Tooltip>
                  </Marker>
                  <Polyline
                    positions={issState.positions.map((point) => [point.latitude, point.longitude])}
                    pathOptions={{ color: "#ff7a18", weight: 4 }}
                  />
                </MapContainer>
              </div>
            ) : null}
          </article>

          <article className="panel">
            <div className="panel__header">
              <div>
                <p className="panel__eyebrow">Real-Time Metrics</p>
                <h2>ISS Speed Trend</h2>
              </div>
            </div>
            {issState.speedHistory.length ? (
              <div className="chart-box">
                <ResponsiveContainer width="100%" height={300}>
                  <LineChart data={issState.speedHistory}>
                    <XAxis dataKey="time" stroke="currentColor" />
                    <YAxis stroke="currentColor" />
                    <ChartTooltip />
                    <Line
                      type="monotone"
                      dataKey="speed"
                      stroke="#ff7a18"
                      strokeWidth={3}
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <LoadingCard lines={5} />
            )}
          </article>

          <article className="panel">
            <div className="panel__header">
              <div>
                <p className="panel__eyebrow">Article Mix</p>
                <h2>News Distribution</h2>
              </div>
            </div>
            {newsState.loading && !Object.keys(newsState.byCategory).length ? (
              <LoadingCard lines={5} />
            ) : (
              <div className="chart-box">
                <ResponsiveContainer width="100%" height={300}>
                  <PieChart>
                    <Pie
                      data={categoryCounts}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      outerRadius={92}
                      onClick={(_, index) => {
                        const selected = categoryCounts[index];
                        if (selected) {
                          setActiveCategoryFilter((current) =>
                            current === selected.id ? "all" : selected.id,
                          );
                        }
                      }}
                    >
                      {categoryCounts.map((entry, index) => (
                        <Cell key={entry.id} fill={pieColors[index % pieColors.length]} />
                      ))}
                    </Pie>
                    <Legend />
                    <ChartTooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </article>
        </section>

        <section className="panel panel--wide">
          <div className="panel__header">
            <div>
              <p className="panel__eyebrow">News Feed</p>
              <h2>Latest Articles</h2>
            </div>
            <div className="toolbar">
              <input
                className="search-input"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                placeholder="Search headlines, sources, descriptions"
              />
              <select
                className="select-input"
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value)}
              >
                <option value="date">Sort by Date</option>
                <option value="source">Sort by Source</option>
              </select>
            </div>
          </div>

          <div className="category-row">
            <button
              className={`chip ${activeCategoryFilter === "all" ? "chip--active" : ""}`}
              onClick={() => setActiveCategoryFilter("all")}
            >
              All
            </button>
            {CATEGORY_CONFIG.map((category) => (
              <button
                key={category.id}
                className={`chip ${activeCategoryFilter === category.id ? "chip--active" : ""}`}
                onClick={() =>
                  setActiveCategoryFilter((current) =>
                    current === category.id ? "all" : category.id,
                  )
                }
              >
                {category.label}
              </button>
            ))}
            {CATEGORY_CONFIG.map((category) => (
              <button
                key={`${category.id}-refresh`}
                className="ghost-button"
                onClick={() => refreshNews(category.id, true)}
              >
                Refresh {category.label}
              </button>
            ))}
          </div>

          {newsState.error ? (
            <div className="error-card">
              <p>{newsState.error}</p>
              <button className="primary-button" onClick={() => refreshNews("all", true)}>
                Retry News Fetch
              </button>
            </div>
          ) : null}

          <div className="news-grid">
            {newsState.loading && !filteredArticles.length
              ? Array.from({ length: 6 }).map((_, index) => <LoadingCard key={index} lines={4} />)
              : filteredArticles.slice(0, 10).map((article) => (
                  <article key={article.id} className="news-card">
                    <div className="news-card__image-wrap">
                      {article.image ? (
                        <img src={article.image} alt={article.title} className="news-card__image" />
                      ) : (
                        <div className="news-card__image news-card__image--fallback">
                          No Image
                        </div>
                      )}
                    </div>
                    <div className="news-card__body">
                      <div className="news-card__meta">
                        <span>{CATEGORY_CONFIG.find((item) => item.id === article.category)?.label}</span>
                        <span>{article.source}</span>
                      </div>
                      <h3>{article.title}</h3>
                      <p>{article.description}</p>
                      <div className="news-card__footer">
                        <span>
                          {article.author} • {formatDate(article.date)}
                        </span>
                        <a
                          className="primary-button primary-button--link"
                          href={article.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Read More
                        </a>
                      </div>
                    </div>
                  </article>
                ))}
          </div>
        </section>

        <section className="panel panel--wide">
          <div className="panel__header">
            <div>
              <p className="panel__eyebrow">Crew Snapshot</p>
              <h2>People in Space Right Now</h2>
            </div>
          </div>
          {astronautState.loading ? (
            <LoadingCard lines={4} />
          ) : astronautState.error ? (
            <div className="error-card">
              <p>{astronautState.error}</p>
              <button className="primary-button" onClick={refreshAstronauts}>
                Retry Astronaut Fetch
              </button>
            </div>
          ) : (
            <div className="astronaut-list">
              {astronautState.names.map((name) => (
                <span key={name} className="astronaut-pill">
                  {name}
                </span>
              ))}
            </div>
          )}
        </section>
      </main>

      <button className="chat-fab" onClick={() => setChatOpen((current) => !current)}>
        {chatOpen ? "Close Chat" : "Open Chat"}
      </button>

      {chatOpen ? (
        <aside className="chat-panel">
          <div className="chat-panel__header">
            <div>
              <p className="panel__eyebrow">Grounded Assistant</p>
              <h3>Dashboard Chatbot</h3>
            </div>
            <button className="ghost-button" onClick={clearChat}>
              Clear Chat
            </button>
          </div>
          <div className="chat-messages">
            {messages.map((message) => (
              <div
                key={message.id}
                className={`chat-bubble ${message.role === "user" ? "chat-bubble--user" : ""}`}
              >
                {message.text}
              </div>
            ))}
            {chatTyping ? <div className="chat-typing">Assistant is typing...</div> : null}
          </div>
          <form className="chat-form" onSubmit={handleChatSubmit}>
            <input
              value={chatInput}
              onChange={(event) => setChatInput(event.target.value)}
              placeholder="Ask about ISS, astronauts, or news"
            />
            <button className="primary-button" type="submit">
              Send
            </button>
          </form>
        </aside>
      ) : null}

      <Toasts toasts={toasts} onDismiss={(id) => setToasts((current) => current.filter((item) => item.id !== id))} />
    </div>
  );
}
