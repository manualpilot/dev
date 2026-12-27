// This is all that a browser gets until it is logged in, so it uses nothing of the app and no packages.
export {};

const form = document.querySelector("form");
const input = document.querySelector("input");
const button = document.querySelector("button");
const message = document.querySelector("p");
if (!form || !input || !button || !message) throw new Error("the page is not complete");
input.focus();

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  button.disabled = true;
  setError("");
  const response = await fetch("/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: input.value }),
  }).catch(() => undefined);
  // The same address has the app now, or nothing at all for who is banned.
  if (response?.ok || response?.status === 403) return window.location.reload();
  button.disabled = false;
  setError(response?.status === 401 ? "Wrong password" : "The server could not be reached");
  input.select();
});

function setError(error: string) {
  if (message) message.textContent = error;
  input?.setAttribute("aria-invalid", String(error !== ""));
}
