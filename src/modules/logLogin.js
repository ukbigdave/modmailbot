const crypto = require("crypto");
const fs = require("fs").promises;
const cookieParser = require("cookie-parser");
const fetch = require("node-fetch");

const callbackPath = "/oauth/discord/callback";
const stateCookie = "__Host-modmail-state";
const sessionCookie = "__Host-modmail-session";
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax", path: "/" };
const stateLifetime = 5 * 60 * 1000;
const sessionLifetime = 30 * 60 * 1000;
const snowflake = /^\d{17,20}$/;

async function identify(config, code, redirectUri) {
  const tokenResponse = await fetch("https://discord.com/api/v10/oauth2/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: redirectUri,
      code,
    }),
    timeout: 8000,
    redirect: "error",
  });
  if (! tokenResponse.ok) throw new Error("Discord token exchange failed");
  const token = await tokenResponse.json();
  if (! token.access_token || token.token_type?.toLowerCase() !== "bearer") {
    throw new Error("Invalid Discord token response");
  }
  const response = await fetch("https://discord.com/api/v10/users/@me", {
    headers: { Authorization: `Bearer ${token.access_token}` },
    timeout: 8000,
    redirect: "error",
  });
  if (! response.ok) throw new Error("Discord identity lookup failed");
  return (await response.json()).id;
}

async function isLogStaff(bot, config, userId) {
  const guild = bot.guilds.get(config.guildId);
  if (! guild || guild.unavailable || ! guild.shard.ready) return false;

  // Read support-bot's current /settings data so group edits apply to existing sessions.
  const settings = JSON.parse(await fs.readFile(config.settingsFile, "utf8"));
  const roles = settings.guilds?.[config.guildId]?.roles;
  if (settings.version !== 1 || ! Array.isArray(roles?.staff) || ! Array.isArray(roles.admin)) return false;
  const member = guild.members.get(userId) || await bot.getRESTGuildMember(guild.id, userId);
  return member.roles.some(role => roles.staff.includes(role) || roles.admin.includes(role));
}

function safeReturnPath(value, logPath) {
  if (typeof value !== "string" || value.length > 1800 || /[\\#\x00-\x1f\x7f]/.test(value)) return false;
  const path = value.split("?")[0].replace(/\/$/, "");
  const parts = path.split("/");
  if (parts[0] !== "") return false;
  if (parts.length === 3 && (parts[1] === logPath || parts[1] === "logs")) {
    return /^[a-z0-9_-]+$/i.test(parts[2]);
  }
  return parts.length === 4 && parts[1] === "attachments" &&
    /^\d+$/.test(parts[2]) && /^[\w.-]+$/.test(parts[3]) && ! [".", ".."].includes(parts[3]);
}

function registerLogRoutes(server, config, handlers, checkStaff, getIdentity = identify) {
  const login = config.logLogin;
  if (! login) {
    server.get("/logs/:threadId", handlers.logs);
    server.get("/attachments/:attachmentId/:filename", handlers.attachments);
    return;
  }

  const origin = new URL(config.url);
  if (origin.protocol !== "https:" || origin.origin !== config.url) {
    throw new Error("Discord log login requires url to be an HTTPS origin without a trailing slash");
  }
  const callback = origin.origin + callbackPath;
  const readCookies = cookieParser(login.sessionSecret);
  function privateResponse(req, res, next) {
    res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
    next();
  }

  async function requireStaff(req, res, next) {
    const session = req.signedCookies[sessionCookie];
    if (session?.expires > Date.now() && typeof session.userId === "string" && snowflake.test(session.userId)) {
      try {
        if (await checkStaff(session.userId)) return next();
      } catch {
        // Missing membership, unavailable settings or a Discord failure all deny access.
      }
      return res.sendStatus(403);
    }

    if (! safeReturnPath(req.originalUrl, login.logPath)) return res.sendStatus(400);
    const state = crypto.randomBytes(32).toString("hex");
    res.cookie(stateCookie, { state, path: req.originalUrl, expires: Date.now() + stateLifetime }, {
      ...cookieOptions, signed: true, maxAge: stateLifetime,
    });
    const query = new URLSearchParams({
      client_id: login.clientId, redirect_uri: callback, response_type: "code", scope: "identify", state,
    });
    res.redirect(`https://discord.com/oauth2/authorize?${query}`);
  }

  server.get(callbackPath, privateResponse, readCookies, async (req, res) => {
    const pending = req.signedCookies[stateCookie];
    res.clearCookie(stateCookie, cookieOptions);
    if (! (pending?.expires > Date.now()) || ! pending.state || pending.state !== req.query.state ||
        ! safeReturnPath(pending.path, login.logPath) || typeof req.query.code !== "string" || ! req.query.code) {
      return res.sendStatus(403);
    }
    try {
      const userId = await getIdentity(login, req.query.code, callback);
      if (typeof userId !== "string" || ! snowflake.test(userId)) return res.sendStatus(403);
      res.cookie(sessionCookie, { userId, expires: Date.now() + sessionLifetime }, {
        ...cookieOptions, signed: true, maxAge: sessionLifetime,
      });
      res.redirect(303, pending.path);
    } catch {
      res.sendStatus(403);
    }
  });

  const guard = [privateResponse, readCookies, requireStaff];
  const logRoutes = Array.from(new Set(["/logs/:threadId", `/${login.logPath}/:threadId`]));
  server.get(logRoutes, guard, handlers.logs);
  server.get("/attachments/:attachmentId/:filename", guard, (req, res, next) => {
    res.attachment(req.params.filename);
    next();
  }, handlers.attachments);
}

module.exports = { registerLogRoutes, isLogStaff };
