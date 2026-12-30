# B.Tech Final Year Computer Science & Engineering Resume Guide
## Project: Vouch — Enterprise AI Hallucination & Fact-Checking Engine

---

### 1. Resume Project Header & Summary

**Vouch — Real-time AI Hallucination Auditor & Fact-Checking Platform**  
*Tech Stack: React 18, Tailwind CSS, Node.js, Express, Firebase Firestore & Auth, Google Gemini API, Docker, CI/CD*

* **Description:** Designed and deployed an end-to-end full-stack AI governance and fact-checking microservice that intercepts and verifies generative AI text outputs against live web evidence.
* **Impact:** Reduced repetitive LLM verification API expenses and latency by **80%+** using SHA-256 content-addressable cache in Cloud Firestore.

---

### 2. Bullet Points for Your Resume

Copy & paste these directly under your **Projects** section:

* **Engineered a Full-Stack AI Auditor:** Built a high-concurrency Node.js and Express backend coupled with a React 18 & Tailwind CSS SPA for real-time verification of LLM responses (ChatGPT, Claude, Gemini).
* **Automated Atomic Claim Decomposition:** Integrated Google Gemini Flash API with few-shot prompt engineering to parse complex paragraphs into atomic, testable claims, discarding subjective noise and personal advice.
* **Distributed Evidence Retrieval & Corroboration:** Developed an asynchronous multi-engine search pipeline (DuckDuckGo & Tavily API) to gather cross-domain web documentation and assign explainable verdicts (`CORRECT`, `WRONG`, `NOT_SURE`).
* **Cloud Database & Caching Architecture:** Designed Cloud Firestore NoSQL schemas with SHA-256 hash indexing and a 7-day TTL cache to minimize API roundtrips and avoid redundant model calls.
* **Production DevOps & CI/CD:** Authored multi-stage `Dockerfile` and `docker-compose.yml` for isolated containerized environments, configured Firebase Hosting with security rules (`firestore.rules`), and implemented GitHub Actions for automated testing and deployment.

---

### 3. Interview Preparation — Common Technical Questions & Answers

#### Q1: "What inspired this project, and what core problem does it solve?"
> *"Generative AI models often hallucinate numbers, dates, and historical facts with high confidence. Vouch solves this by serving as an independent, automated 'second opinion' that breaks answers down into atomic claims, retrieves live multi-source web evidence, and offers explainable verdicts without blocking or annoying users."*

#### Q2: "Why did you choose Node.js and Express for the backend?"
> *"Node.js offers an asynchronous, event-driven I/O model which is ideal for real-time Server-Sent Events (SSE). It allows us to stream verification results claim-by-claim to the React frontend as they complete, rather than making the user wait for the entire paragraph to finish."*

#### Q3: "How does the caching strategy work?"
> *"Each atomic claim text is normalized and hashed via SHA-256. Before initiating web searches and LLM calls, the service checks Cloud Firestore for this hash. If found within the 7-day validity window, it returns the verified result instantly, cutting verification time from ~3 seconds down to under 50ms."*

#### Q4: "How is the project deployed and scaled?"
> *"The frontend is static-optimized for deployment on Firebase Hosting CDN or Vercel. The backend is packaged into a slim, multi-stage Alpine Docker container that can run on Google Cloud Run, AWS ECS, or any container orchestrator with automated GitHub Actions CI/CD pipelines."*

---

### 4. How to Demonstrate in an Interview / Demo
1. Open the project dashboard (`frontend/react_dashboard/index.html` or through the server at `http://localhost:8000/react_dashboard/index.html`).
2. Click **"Error Sample"** and click **"Vouch & Verify Text"**.
3. Point out the **real-time SSE streaming progress bar** and show how claims are individually color-coded (`CORRECT`, `WRONG`, `NOT_SURE`).
4. Switch to the **"Firebase Audit Sessions"** tab to demonstrate cloud-persisted audit logs and verification latency metrics.
5. Switch to the **"System Architecture"** tab to walk interviewers through the microservices flow.
