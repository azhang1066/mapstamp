---
name: Assistant tool calling
description: The assistant's OpenAI model needs the Responses API for function tools
---

Use the Responses API when giving the assistant model function tools.

**Why:** on 2026-12-29, `gpt-6.1-sol` returned 400 in Chat Completions when tools were passed at its default reasoning effort, and also rejected `reasoning_effort: "none"`. The same request with tools worked through `/responses`.

**How to apply:** any new tool or model change for the assistant. Type checks do not catch this, so send one real request.

Writes go through the browser: the map is local-first and saves the whole map, so a server-side write by the assistant would be overwritten by the next client save.
