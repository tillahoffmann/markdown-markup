# ADR 0001: API rate limiting strategy

## Status

Accepted

## Context

We need to protect the public API from abuse without penalizing well-behaved
clients. The team proposed a {==token bucket==}{>>#a1b2 @till: is this the right cap for launch? | @agent: capped at 3 req/s per key, burst 10<<} algorithm applied
per API key at the gateway.

A few endpoints are {==exempt from limiting==}{>>#c3d4 @till: which ones, exactly? list them here<<} because
they are already protected upstream.

## Decision

Adopt a token-bucket limiter at the gateway, keyed by API key.

{>>#e5f6 @till: add a short note on how bursts are handled before we finalize this ADR<<}

## Consequences

Clients that exceed their bucket receive `429 Too Many Requests` with a
`Retry-After` header.
