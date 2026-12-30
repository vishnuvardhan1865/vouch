"""
Vouch LLM Provider Interface (backend/llm.py)
---------------------------------------------
Encapsulates all LLM calls behind a single clean asynchronous interface.
Default provider is Google Gemini, communicating over async HTTP with
automatic model failover, exponential backoff for 503/429 spikes,
and strict JSON parsing.
"""

import json
import logging
import asyncio
from typing import Optional, Dict, Any, List
import httpx

from . import config

logger = logging.getLogger("vouch.llm")

# Fast and available models with low latency
FALLBACK_MODELS = [
    "gemini-3-flash-preview",
    "gemini-3.1-flash-lite-preview",
    "gemini-3.5-flash",
]

# Concurrency semaphore to stay well within free-tier RPM limits
LLM_SEMAPHORE = asyncio.Semaphore(2)


class LLMClient:
    """Async client for interacting with Gemini API with resilient failover."""

    def __init__(self, api_key: Optional[str] = None, model: Optional[str] = None):
        self.api_key = api_key or config.GEMINI_API_KEY
        self.preferred_model = model or config.GEMINI_MODEL
        # Place preferred model first in the list
        self.models = [self.preferred_model] + [m for m in FALLBACK_MODELS if m != self.preferred_model]

    async def generate_text(
        self,
        prompt: str,
        system_instruction: Optional[str] = None,
        temperature: float = 0.2,
        json_mode: bool = False,
        timeout: float = 25.0,
    ) -> str:
        """
        Sends a completion request to Gemini with automatic model failover
        if a 503 (high demand) or 429 (rate limit) occurs.
        """
        if not self.api_key:
            raise ValueError("GEMINI_API_KEY is not configured in .env")

        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": self.api_key,
        }

        generation_config: Dict[str, Any] = {
            "temperature": temperature,
            "maxOutputTokens": 2048,
        }
        if json_mode:
            generation_config["responseMimeType"] = "application/json"

        body: Dict[str, Any] = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": generation_config,
        }

        if system_instruction:
            body["systemInstruction"] = {"parts": [{"text": system_instruction}]}

        async with LLM_SEMAPHORE:
            last_error = None

            for model_name in self.models:
                endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent"

                for attempt in range(2):
                    try:
                        async with httpx.AsyncClient(timeout=timeout) as client:
                            response = await client.post(endpoint, headers=headers, json=body)

                            # Handle 503 or 429 with short backoff or model failover
                            if response.status_code in (503, 429):
                                logger.warning(
                                    f"Model {model_name} returned {response.status_code}. Retrying or switching model..."
                                )
                                await asyncio.sleep(0.8 * (attempt + 1))
                                continue

                            if response.status_code != 200:
                                last_error = RuntimeError(f"Gemini API error ({response.status_code}): {response.text}")
                                break  # Try next model

                            data = response.json()
                            candidates = data.get("candidates", [])
                            if not candidates:
                                break

                            content = candidates[0].get("content", {})
                            parts = content.get("parts", [])
                            if not parts:
                                return ""

                            return parts[0].get("text", "").strip()

                    except (httpx.TimeoutException, httpx.NetworkError) as err:
                        logger.warning(f"Network error on {model_name}: {err}")
                        last_error = err
                        await asyncio.sleep(0.5)

            raise last_error or RuntimeError("All Gemini candidate models failed to respond")

    async def generate_json(
        self,
        prompt: str,
        system_instruction: Optional[str] = None,
        temperature: float = 0.1,
        timeout: float = 25.0,
    ) -> Dict[str, Any]:
        """Requests strict JSON from the model with robust cleaning."""
        raw = await self.generate_text(
            prompt=prompt,
            system_instruction=system_instruction,
            temperature=temperature,
            json_mode=True,
            timeout=timeout,
        )

        cleaned = raw.strip()
        if cleaned.startswith("```json"):
            cleaned = cleaned[7:]
        elif cleaned.startswith("```"):
            cleaned = cleaned[3:]
        if cleaned.endswith("```"):
            cleaned = cleaned[:-3]
        cleaned = cleaned.strip()

        return json.loads(cleaned)
