# ISS + News Dashboard

A responsive React + Vite dashboard that combines:

- Live ISS tracking with map, trajectory, coordinates, nearest place, and speed calculation
- Latest news cards with category filtering, search, sorting, refresh actions, and local caching
- A grounded chatbot that answers using dashboard data only
- Interactive charts for ISS speed history and news distribution

## Local setup

1. Install dependencies:
   `npm install`
2. Create `.env` from `.env.example`
3. Start the development server:
   `npm run dev`
4. Create a production build:
   `npm run build`

## Environment variables

Create a `.env` file in the project root:

```bash
VITE_AI_TOKEN=your_huggingface_token_here
HF_API_TOKEN=your_huggingface_token_here
```

Notes:

- The dashboard uses free news APIs by default:
  Hacker News Algolia API for technology
  Spaceflight News API for science
- `HF_API_TOKEN` is used by the Vercel serverless chat endpoint so the token does not need to be exposed in the browser.
- `VITE_AI_TOKEN` remains as a browser fallback for local development.
- The chatbot now uses Hugging Face Router chat completions with `mistralai/Mistral-7B-Instruct-v0.2:featherless-ai`.
- If the AI token is missing, the chatbot still works through local grounded response logic using loaded dashboard data.

## Main features

- Auto-refresh ISS position every 15 seconds
- Haversine-based speed calculation
- Last 15 ISS points rendered as a map trajectory
- People-in-space section with current astronaut names
- Two news categories with per-category refresh
- Search and sorting controls
- News cached in `localStorage` for 15 minutes
- Dark and light mode with persistence
- Floating chatbot with last 30 messages stored in `localStorage`
- Toast notifications, loading states, and retry handling

## Deployment to Vercel

1. Push the project to a public GitHub repository.
2. Install Vercel CLI if needed:
   `npm i -g vercel`
3. Login:
   `vercel login`
4. Deploy:
   `vercel`
5. Deploy to production:
   `vercel --prod`
6. In the Vercel dashboard, add:
   `VITE_NEWS_API_KEY`
   `VITE_AI_TOKEN`

## Assignment answer

Question: Which LLM model did you use in this application, and why?

Answer:

I used `mistralai/Mistral-7B-Instruct-v0.2` through the Hugging Face Inference API because it is the model specified in the assignment, it follows instruction-style prompts well, and it works effectively for grounded responses when restricted to the dashboard’s ISS and news context.
