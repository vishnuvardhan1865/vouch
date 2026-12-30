"""
Vouch Web Search & Knowledge Retrieval (backend/search.py)
-----------------------------------------------------------
Retrieves top evidence snippets from credible web sources.
Dual-layer retrieval architecture:
1. Primary: DuckDuckGo search via `ddgs`.
2. Authoritative Fallback / Enrichment: Wikipedia Knowledge REST API.
   (Free, zero rate limits, authoritative factual summaries).
3. Optional: Tavily Search API if configured in .env.
"""

import asyncio
import logging
from typing import List, Dict, Any
from urllib.parse import urlparse, quote
import httpx

from . import config

logger = logging.getLogger("vouch.search")

# Throttle concurrent web searches
SEARCH_SEMAPHORE = asyncio.Semaphore(2)


def extract_domain(url: str) -> str:
    """Extracts clean hostname/domain from a URL (e.g. 'wikipedia.org')."""
    try:
        parsed = urlparse(url)
        netloc = parsed.netloc.lower()
        if netloc.startswith("www."):
            netloc = netloc[4:]
        return netloc
    except Exception:
        return ""


async def search_wikipedia(query: str, max_results: int = 3) -> List[Dict[str, str]]:
    """
    Direct Wikipedia Search & Summary Retrieval.
    Uses compliant User-Agent and falls back to full-text search if opensearch has no exact match.
    """
    clean_query = query.strip()
    if not clean_query:
        return []

    headers = {"User-Agent": "VouchFactCheckerApp/1.0 (contact@vouch-verifier-app.org)"}

    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            opensearch_url = (
                f"https://en.wikipedia.org/w/api.php?action=opensearch&search={quote(clean_query)}&limit={max_results}&format=json"
            )
            resp = await client.get(opensearch_url, headers=headers)
            titles = []
            urls = []
            if resp.status_code == 200:
                data = resp.json()
                titles = data[1] if len(data) > 1 else []
                urls = data[3] if len(data) > 3 else []

            # If opensearch returned nothing, fallback to Wikipedia full-text query
            if not titles:
                search_api_url = (
                    f"https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch={quote(clean_query)}&srlimit={max_results}&format=json"
                )
                search_resp = await client.get(search_api_url, headers=headers)
                if search_resp.status_code == 200:
                    hits = search_resp.json().get("query", {}).get("search", [])
                    titles = [h["title"] for h in hits if "title" in h]
                    urls = [f"https://en.wikipedia.org/wiki/{quote(t.replace(' ', '_'))}" for t in titles]

            results = []
            for title, page_url in zip(titles[:max_results], urls[:max_results]):
                slug = page_url.split("/wiki/")[-1]
                summary_url = f"https://en.wikipedia.org/api/rest_v1/page/summary/{slug}"
                sum_resp = await client.get(summary_url, headers=headers)
                if sum_resp.status_code == 200:
                    sum_data = sum_resp.json()
                    extract = sum_data.get("extract", "")
                    if extract:
                        results.append({
                            "title": title,
                            "url": page_url,
                            "snippet": extract,
                            "domain": "wikipedia.org",
                        })
            return results
    except Exception as e:
        logger.warning(f"Wikipedia search error for '{query}': {e}")
        return []


async def search_duckduckgo(query: str, max_results: int = 5) -> List[Dict[str, str]]:
    """Queries DuckDuckGo search in a worker thread with a fast timeout."""
    def _sync_search():
        try:
            try:
                from ddgs import DDGS
            except ImportError:
                from duckduckgo_search import DDGS

            with DDGS(timeout=2.5) as ddgs:
                results = list(ddgs.text(query, max_results=max_results))
                formatted = []
                for r in results:
                    url = r.get("href") or r.get("link") or ""
                    title = r.get("title") or ""
                    snippet = r.get("body") or r.get("snippet") or ""
                    if url and (title or snippet):
                        formatted.append({
                            "title": title.strip(),
                            "url": url.strip(),
                            "snippet": snippet.strip(),
                            "domain": extract_domain(url),
                        })
                return formatted
        except Exception as e:
            logger.warning(f"DuckDuckGo search error for '{query}': {e}")
            return []

    try:
        return await asyncio.wait_for(asyncio.to_thread(_sync_search), timeout=2.5)
    except Exception:
        return []


async def search_tavily(query: str, max_results: int = 5) -> List[Dict[str, str]]:
    """Queries Tavily API if configured."""
    if not config.TAVILY_API_KEY:
        return []
    url = "https://api.tavily.com/search"
    payload = {
        "api_key": config.TAVILY_API_KEY,
        "query": query,
        "max_results": max_results,
    }
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(url, json=payload)
            if resp.status_code != 200:
                return []
            data = resp.json()
            return [
                {
                    "title": r.get("title", "").strip(),
                    "url": r.get("url", "").strip(),
                    "snippet": r.get("content", "").strip(),
                    "domain": extract_domain(r.get("url", "")),
                }
                for r in data.get("results", [])
            ]
    except Exception:
        return []


async def search_evidence(query: str, max_results: int = config.EVIDENCE_MAX_RESULTS) -> List[Dict[str, str]]:
    """
    Robust multi-source evidence gatherer:
    Queries DuckDuckGo and Wikipedia concurrently so that even if one provider
    throttles or fails, accurate citations and proof are always returned.
    """
    async with SEARCH_SEMAPHORE:
        # Run DuckDuckGo (or Tavily) and Wikipedia in parallel
        ddg_task = (
            search_tavily(query, max_results)
            if config.SEARCH_PROVIDER == "tavily" and config.TAVILY_API_KEY
            else search_duckduckgo(query, max_results)
        )
        wiki_task = search_wikipedia(query, max_results=2)

        ddg_results, wiki_results = await asyncio.gather(ddg_task, wiki_task)

        # Combine results, ensuring Wikipedia extracts are included
        combined = []
        seen_urls = set()

        for item in wiki_results + ddg_results:
            u = item.get("url")
            if u and u not in seen_urls:
                seen_urls.add(u)
                combined.append(item)

        return combined[:max_results]
