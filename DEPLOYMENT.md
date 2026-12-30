# Deployment Guide — Vouch AI Fact Checker

This guide covers three standard industry deployment options suitable for your final-year B.Tech project presentation, live portfolio link, and recruiter demonstrations:

1. **Option 1 (Recommended & Free): Firebase Hosting (Frontend) + Render / Railway (Node Backend)**
2. **Option 2 (Single Platform, 100% Free): Render or Railway Web Service**
3. **Option 3 (Cloud Enterprise): Google Cloud Run (Dockerized Container)**

---

## Prerequisites: Git Repository
Before deploying to any platform, push your project to GitHub:
```bash
git init
git add .
git commit -m "feat: complete Vouch AI Fact Checker with React, Node.js, and Firebase"
git branch -M main
git remote add origin https://github.com/<your-username>/vouch.git
git push -u origin main
```

---

## Option 1: Firebase Hosting (Frontend) + Render (Node Backend)
This setup provides a `.web.app` domain for your React frontend and a fast cloud backend.

### Part A: Deploy Node.js Backend to Render (Free)
1. Sign up / Log in to [render.com](https://render.com) using your GitHub account.
2. Click **New +** > **Web Service**.
3. Select your repository `vouch`.
4. Fill in the service settings:
   - **Name:** `vouch-backend`
   - **Root Directory:** `node_backend`
   - **Environment:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `node src/server.js`
   - **Plan:** Free
5. Under **Environment Variables**, add:
   - `NODE_ENV` = `production`
   - `PORT` = `8000`
   - `GEMINI_API_KEY` = `<your-gemini-key>`
   - `GEMINI_MODEL` = `gemini-1.5-flash`
   - `MOCK_MODE` = `false`
   - `SEARCH_PROVIDER` = `duckduckgo`
6. Click **Create Web Service**. Once deployed, Render provides a URL like:
   `https://vouch-backend.onrender.com`

### Part B: Deploy Frontend to Firebase Hosting (Free)
1. Install Firebase CLI (if not already installed):
   ```bash
   npm install -g firebase-tools
   ```
2. Log in and initialize:
   ```bash
   firebase login
   firebase init hosting
   ```
   - When asked for public directory, specify: `frontend`
   - Configure as single-page app: `Yes`
   - Overwrite index.html: `No`
3. In `frontend/react_dashboard/index.html` (or `frontend/app.js`), point your API calls to your Render backend URL:
   ```javascript
   const API_BASE = window.location.hostname === "localhost" 
     ? "" 
     : "https://vouch-backend.onrender.com";
   // Example: fetch(`${API_BASE}/check`, { ... })
   ```
4. Deploy:
   ```bash
   firebase deploy --only hosting
   ```
   Firebase gives you your live URL: `https://<your-project-id>.web.app`

---

## Option 2: Render Single Web Service (Full Stack in 1 Service)
Because our Express server already statically serves both the vanilla and React frontend from `frontend/`, you can host everything in a single free service:

1. Create a **New Web Service** on Render.
2. Select repository `vouch`.
3. Set:
   - **Root Directory:** Leave empty (root)
   - **Build Command:** `cd node_backend && npm install`
   - **Start Command:** `node node_backend/src/server.js`
4. Add environment variables:
   - `GEMINI_API_KEY` = `<your-api-key>`
   - `PORT` = `10000`
   - `NODE_ENV` = `production`
5. Click **Create Web Service**.
6. When done, your full app is live at:
   - Dashboard: `https://<your-app>.onrender.com/react_dashboard/index.html`
   - Auditor: `https://<your-app>.onrender.com`

---

## Option 3: Google Cloud Run (Using the Dockerfile)
Google Cloud Run runs your containerized microservice with auto-scaling to zero when idle.

1. Install Google Cloud SDK (`gcloud`).
2. Authenticate and set project:
   ```bash
   gcloud auth login
   gcloud config set project <your-gcp-project-id>
   ```
3. Build and submit your Docker image using Google Cloud Build:
   ```bash
   gcloud builds submit --tag gcr.io/<your-gcp-project-id>/vouch-service
   ```
4. Deploy container to Cloud Run:
   ```bash
   gcloud run deploy vouch-service \
     --image gcr.io/<your-gcp-project-id>/vouch-service \
     --platform managed \
     --region us-central1 \
     --allow-unauthenticated \
     --set-env-vars GEMINI_API_KEY=<your-gemini-key>,NODE_ENV=production,PORT=8080
   ```
5. Cloud Run returns a secure HTTPS URL: `https://vouch-service-xxxx-uc.a.run.app`.

---

## Setting Up GitHub Actions CI/CD (Automated Deployment)
Your repository already has a workflow defined at [.github/workflows/ci-cd.yml](file:///c:/Users/LENOVO/Desktop/vouch/.github/workflows/ci-cd.yml).

To enable automated deployments whenever you push to GitHub:
1. Go to your GitHub repository > **Settings** > **Secrets and variables** > **Actions**.
2. Add the following repository secrets:
   - `FIREBASE_SERVICE_ACCOUNT`: Content of your Firebase service account private key JSON.
   - `GEMINI_API_KEY`: Your Gemini API key.
3. Every `git push origin main` will automatically run tests, verify Docker image building, and deploy to Firebase Hosting.

---

## Resume Tip: How to Showcase Deployment
Add this line to your project section on your resume:
> **Live Demo:** `https://vouch-ai-verifier.web.app` | **API:** `https://vouch-backend.onrender.com`  
> *Containerized with Docker, deployed with GitHub Actions CI/CD, and hosted on Firebase & Render.*
