interface AuthResponse {
  authenticated?: boolean;
  username?: string;
  error?: string;
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing auth element: #${id}`);
  return el as T;
}

export function initAuth(): void {
  const overlay = getEl<HTMLDivElement>("authOverlay");
  const form = getEl<HTMLFormElement>("authForm");
  const userInput = getEl<HTMLInputElement>("authUser");
  const passInput = getEl<HTMLInputElement>("authPass");
  const errorBox = getEl<HTMLDivElement>("authError");
  const submitBtn = getEl<HTMLButtonElement>("authSubmit");
  const logoutBtn = getEl<HTMLButtonElement>("logoutBtn");

  function showLockScreen(message = ""): void {
    overlay.classList.remove("hidden");
    logoutBtn.style.display = "none";
    errorBox.textContent = message;
    passInput.value = "";
    userInput.focus();
  }

  function unlockScreen(): void {
    overlay.classList.add("hidden");
    logoutBtn.style.display = "inline-flex";
    errorBox.textContent = "";
    passInput.value = "";
  }

  async function checkSession(): Promise<void> {
    try {
      const res = await fetch("/auth/me", { credentials: "same-origin" });
      if (res.ok) {
        unlockScreen();
        return;
      }
      showLockScreen();
    } catch {
      showLockScreen("> AUTH SERVER UNREACHABLE. START server.mjs.");
    }
  }

  form.addEventListener("submit", async (e: SubmitEvent) => {
    e.preventDefault();
    submitBtn.disabled = true;
    errorBox.textContent = "> VERIFYING CLEARANCE...";

    try {
      const res = await fetch("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          username: userInput.value.trim(),
          password: passInput.value,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as AuthResponse;

      if (!res.ok) {
        errorBox.textContent = `> ${data.error ?? "ACCESS DENIED"}`;
        passInput.value = "";
        passInput.focus();
        return;
      }

      unlockScreen();
    } catch {
      errorBox.textContent = "> CONNECTION LOST TO AUTH SERVER.";
    } finally {
      submitBtn.disabled = false;
    }
  });

  logoutBtn.addEventListener("click", async () => {
    try {
      await fetch("/auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });
    } finally {
      showLockScreen("> SESSION TERMINATED.");
    }
  });

  window.addEventListener("lni:unauthorized", () => {
    showLockScreen("> SESSION EXPIRED. RE-AUTHENTICATE.");
  });

  void checkSession();
}