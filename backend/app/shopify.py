"""Shopify order lookup (Pro add-on).

Privacy rule: an order is only revealed when the customer supplies BOTH the
order number AND the email used on that order. Otherwise anyone could type
"#1001" and read someone else's address.
"""
from __future__ import annotations

import re

import httpx

ORDER_RE = re.compile(r"(?:order\s*(?:number|no\.?|#)?\s*:?\s*#?|#)\s*(\d{3,10})\b", re.I)
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
API_VERSION = "2024-10"


def find_order_request(texts: list[str]) -> tuple[str | None, str | None]:
    order, email = None, None
    for t in reversed(texts):
        if order is None and (m := ORDER_RE.search(t)):
            order = m.group(1)
        if email is None and (m := EMAIL_RE.search(t)):
            email = m.group(0).lower()
    return order, email


def mentions_order(text: str) -> bool:
    return bool(re.search(r"\b(order|tracking|shipment|shipping status|delivery|parcel|package)\b", text, re.I))


async def lookup_order(shop_domain: str, token: str, order_number: str, email: str) -> str | None:
    """Return a plain-text summary for the LLM context, or None if not found / email mismatch."""
    shop = shop_domain.removeprefix("https://").removeprefix("http://").rstrip("/")
    query = """
    query($q: String!) {
      orders(first: 1, query: $q) {
        edges { node {
          name email createdAt displayFinancialStatus displayFulfillmentStatus
          totalPriceSet { shopMoney { amount currencyCode } }
          lineItems(first: 10) { edges { node { title quantity } } }
          fulfillments(first: 5) { status trackingInfo(first: 3) { company number url } estimatedDeliveryAt }
        } }
      }
    }"""
    async with httpx.AsyncClient(timeout=10) as c:
        r = await c.post(
            f"https://{shop}/admin/api/{API_VERSION}/graphql.json",
            headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
            json={"query": query, "variables": {"q": f"name:#{order_number}"}},
        )
        r.raise_for_status()
        edges = r.json().get("data", {}).get("orders", {}).get("edges", [])
    if not edges:
        return None
    o = edges[0]["node"]
    if (o.get("email") or "").lower() != email.lower():
        return None
    items = ", ".join(f"{e['node']['quantity']}× {e['node']['title']}" for e in o["lineItems"]["edges"])
    tracking = []
    for f in o.get("fulfillments") or []:
        for t in f.get("trackingInfo") or []:
            tracking.append(f"{t.get('company') or 'Carrier'} {t.get('number') or ''} {t.get('url') or ''}".strip())
        if f.get("estimatedDeliveryAt"):
            tracking.append(f"Estimated delivery: {f['estimatedDeliveryAt'][:10]}")
    total = o["totalPriceSet"]["shopMoney"]
    return (
        f"Order {o['name']} placed {o['createdAt'][:10]}. Payment: {o['displayFinancialStatus']}. "
        f"Fulfillment: {o['displayFulfillmentStatus']}. Items: {items}. Total: {total['amount']} {total['currencyCode']}. "
        + (f"Tracking: {'; '.join(tracking)}." if tracking else "No tracking number yet.")
    )
