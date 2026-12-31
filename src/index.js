
async function verifySignature(body, signature, secret) {
  if (!signature || !secret || !signature.startsWith("sha256=")) {
    return false;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const hash = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(body)
  );

  const expected = "sha256=" +
    Array.from(new Uint8Array(hash))
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");

  if (signature.length !== expected.length) return false;

  let mismatch = 0;

  for (let i = 0; i < expected.length; i++) {
    mismatch |= signature.charCodeAt(i) ^ expected.charCodeAt(i);
  }

  return mismatch === 0;
}

// FACEBOOK DATA DELETION SIGNATURE
async function verifyDeletionRequest(signedRequest, secret) {
  if (!signedRequest || !secret) return false;

  const parts = signedRequest.split(".");
  if (parts.length !== 2) return false;

  try {
    const decode = value => {
      const binary = atob(
        value.replace(/-/g, "+").replace(/_/g, "/")
          .padEnd(Math.ceil(value.length / 4) * 4, "=")
      );

      return Uint8Array.from(binary, c => c.charCodeAt(0));
    };

    const signature = decode(parts[0]);
    const payloadBytes = decode(parts[1]);

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );

    const expected = new Uint8Array(
      await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(parts[1])
      )
    );

    if (signature.length !== expected.length) return false;

    let mismatch = 0;

    for (let i = 0; i < expected.length; i++) {
      mismatch |= signature[i] ^ expected[i];
    }

    if (mismatch !== 0) return false;

    const payload = JSON.parse(
      new TextDecoder().decode(payloadBytes)
    );

    if (
      payload.algorithm !== "HMAC-SHA256" ||
      !payload.user_id
    ) {
      return false;
    }

    return payload;
  } catch {
    return false;
  }
}

// CONFIGURATION
const GITHUB_OWNER = "alexkiambo821-arch";
const GITHUB_REPO = "TL-TV";
const GITHUB_BRANCH = "main";
const PROGRAMME_FOLDER = "programmes";
const NEWS_FOLDER = "news";

const ALLOWED_ROLES = [
  "super_admin",
  "administrator",
  "editor",
  "broadcast_operator"
];

const ALLOWED_ORIGINS = [
  "https://tltvkenya.co.ke",
  "https://www.tltvkenya.co.ke"
];

// COMMON RESPONSE
function jsonResponse(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...headers
    }
  });
}

function getCorsHeaders(request) {
  const origin = request.headers.get("Origin");

  const headers = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400"
  };

  if (ALLOWED_ORIGINS.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}

// SUPABASE ADMIN AUTHENTICATION
async function verifyAdmin(request, env) {
  const authorization = request.headers.get("Authorization") || "";

  if (!authorization.startsWith("Bearer ")) {
    const error = new Error("Administrator authentication required.");
    error.status = 401;
    throw error;
  }

  const token = authorization.slice(7).trim();

  if (!token) {
    const error = new Error("Invalid administrator token.");
    error.status = 401;
    throw error;
  }

  const requiredSettings = [
    "SUPABASE_URL",
    "SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_SERVICE_ROLE_KEY"
  ];

  const missing = requiredSettings.filter(
    name => !env[name] || !String(env[name]).trim()
  );

  if (missing.length > 0) {
    throw new Error(
      "Missing Cloudflare Worker settings: " + missing.join(", ")
    );
  }

  const baseUrl = env.SUPABASE_URL.trim().replace(/\/+$/, "");

  const authResponse = await fetch(
    baseUrl + "/auth/v1/user",
    {
      method: "GET",
      headers: {
        "apikey": env.SUPABASE_PUBLISHABLE_KEY.trim(),
        "Authorization": "Bearer " + token,
        "Accept": "application/json"
      }
    }
  );

  if (!authResponse.ok) {
    const error = new Error(
      "Your administrator session is invalid or expired."
    );
    error.status = 401;
    throw error;
  }

  const user = await authResponse.json();

  if (!user.id) {
    const error = new Error("Unable to identify administrator.");
    error.status = 401;
    throw error;
  }

  const roleUrl = new URL(
    baseUrl + "/rest/v1/tltv_admin_roles"
  );

  roleUrl.searchParams.set("user_id", "eq." + user.id);
  roleUrl.searchParams.set("select", "role");
  roleUrl.searchParams.set("limit", "1");

  const roleResponse = await fetch(roleUrl.toString(), {
    headers: {
      "apikey": env.SUPABASE_SERVICE_ROLE_KEY,
      "Authorization": "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY
    }
  });

  if (!roleResponse.ok) {
    throw new Error("Could not verify administrator permissions.");
  }

  const roles = await roleResponse.json();
  const role = roles[0]?.role;

  if (!ALLOWED_ROLES.includes(role)) {
    const error = new Error(
      "You do not have permission to manage programmes."
    );
    error.status = 403;
    throw error;
  }

  return user;
}

// GITHUB API
async function githubRequest(path, env, options = {}) {
  if (!env.GITHUB_TOKEN) {
    throw new Error("GITHUB_TOKEN is missing from Worker secrets.");
  }

  const response = await fetch(
    "https://api.github.com/repos/" +
    GITHUB_OWNER + "/" + GITHUB_REPO + path,
    {
      ...options,
      headers: {
        "Accept": "application/vnd.github+json",
        "Authorization": "Bearer " + env.GITHUB_TOKEN,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "TL-TV-Digital",
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    }
  );

  const responseText = await response.text();

  let result = null;

  if (responseText) {
    try {
      result = JSON.parse(responseText);
    } catch {
      if (response.ok) {
        throw new Error("GitHub returned an invalid JSON response.");
      }
    }
  }

  if (!response.ok) {
    const error = new Error(
      "GitHub API HTTP " + response.status + ": " +
      (result?.message || responseText || "Unknown GitHub error")
    );

    error.status = response.status;
    throw error;
  }

  return result;
}

// BASE64 DECODING
function decodeBase64(content) {
  const binary = atob(content.replace(/\s/g, ""));

  const bytes = Uint8Array.from(
    binary,
    character => character.charCodeAt(0)
  );

  return new TextDecoder("utf-8").decode(bytes);
}

// BASE64 ENCODING
function encodeBase64(content) {
  const bytes = new TextEncoder().encode(content);
  let binary = "";

  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(
      ...bytes.subarray(i, i + 8192)
    );
  }

  return btoa(binary);
}

// SLUG GENERATION
function createSlug(title) {
  return String(title || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function validateSlug(slug) {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}

// YAML VALUE PARSING
function parseYamlValue(value) {
  value = String(value ?? "").trim();

  if (value.startsWith('"')) {
    try {
      return JSON.parse(value);
    } catch {}
  }

  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'");
  }

  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null" || value === "~") return null;

  return value;
}

// SPLIT MARKDOWN FRONT MATTER AND BODY
function splitMarkdown(content) {
  const normalized = String(content || "").replace(/^\uFEFF/, "");

  const match = normalized.match(
    /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/
  );

  if (!match) {
    return {
      hasFrontMatter: false,
      yaml: "",
      body: normalized
    };
  }

  return {
    hasFrontMatter: true,
    yaml: match[1],
    body: normalized.slice(match[0].length)
  };
}

// READ PROGRAMME MARKDOWN
function parseProgrammeMarkdown(content, slug) {
  const parts = splitMarkdown(content);
  const lines = parts.yaml.split(/\r?\n/);
  const fields = {};

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(
      /^([A-Za-z0-9_-]+):(?:[ \t]*(.*))?$/
    );

    if (!match) continue;

    const key = match[1];
    const rawValue = match[2] ?? "";

    if (
      rawValue === "|" ||
      rawValue === ">" ||
      rawValue === "|-" ||
      rawValue === ">-"
    ) {
      const collected = [];

      while (
        i + 1 < lines.length &&
        (/^\s+/.test(lines[i + 1]) || lines[i + 1] === "")
      ) {
        i++;
        collected.push(lines[i].trim());
      }

      fields[key] = rawValue.startsWith("|")
        ? collected.join("\n")
        : collected.join(" ");
    } else {
      fields[key] = parseYamlValue(rawValue);
    }
  }

  return {
    ...fields,
    slug,
    title: fields.title || "",
    day: fields.day || "",
    start_time: fields.start_time || "",
    end_time: fields.end_time || "",
    hosts: fields.hosts || "",
    description: fields.description || "",
    is_active: fields.is_active !== false &&
      fields.is_active !== "false",
    markdown_body: parts.body
  };
}

// YAML SERIALIZATION
function yamlValue(value) {
  if (typeof value === "boolean") return String(value);
  if (value === null || value === undefined) return '""';

  return JSON.stringify(String(value));
}

// UPDATE PROGRAMME FIELDS WHILE PRESERVING MARKDOWN BODY
function updateProgrammeMarkdown(original, updates) {
  const parts = splitMarkdown(original);

  const lines = parts.yaml
    ? parts.yaml.split(/\r?\n/)
    : [];

  for (const [key, value] of Object.entries(updates)) {
    const pattern = new RegExp(
      "^" + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
      ":[ \\t]*(.*)$"
    );

    const index = lines.findIndex(line => pattern.test(line));
    const replacement = key + ": " + yamlValue(value);

    if (index === -1) {
      lines.push(replacement);
      continue;
    }

    lines[index] = replacement;

    let next = index + 1;

    while (
      next < lines.length &&
      (/^\s+/.test(lines[next]) || lines[next] === "")
    ) {
      lines.splice(next, 1);
    }
  }

  return (
    "---\n" +
    lines.join("\n") +
    "\n---\n" +
    parts.body
  );
}

// PROGRAMME FILE PATH
function programmePath(slug) {
  if (!validateSlug(slug)) {
    throw new Error("Invalid programme filename.");
  }

  return "/" + PROGRAMME_FOLDER + "/" + slug + ".md";
}

// GET ONE PROGRAMME FILE
async function getProgrammeFile(slug, env) {
  const file = await githubRequest(
    "/contents" + programmePath(slug) +
    "?ref=" + GITHUB_BRANCH,
    env
  );

  if (!file || !file.content) {
    throw new Error("Programme file has no readable content.");
  }

  return {
    sha: file.sha,
    content: decodeBase64(file.content),
    path: file.path
  };
}

// SAVE PROGRAMME FILE
async function saveProgrammeFile(slug, content, env, sha = null) {
  const body = {
    message: "Update TL TV programme: " + slug,
    content: encodeBase64(content),
    branch: GITHUB_BRANCH
  };

  if (sha) {
    body.sha = sha;
  }

  return githubRequest(
    "/contents" + programmePath(slug),
    env,
    {
      method: "PUT",
      body: JSON.stringify(body)
    }
  );
}

// LIST ALL PROGRAMMES
async function getAllProgrammes(env) {
  const files = await githubRequest(
    "/contents/" + PROGRAMME_FOLDER +
    "?ref=" + GITHUB_BRANCH,
    env
  );

  if (!Array.isArray(files)) {
    throw new Error("GitHub returned an invalid programmes directory.");
  }

  const markdownFiles = files.filter(file =>
    file.type === "file" &&
    file.name.toLowerCase().endsWith(".md")
  );

  const results = await Promise.all(
    markdownFiles.map(async file => {
      const response = await fetch(file.download_url, {
        headers: {
          "Cache-Control": "no-cache"
        }
      });

      if (!response.ok) {
        throw new Error(
          "Could not read programme: " + file.name
        );
      }

      const content = await response.text();
      const slug = file.name.replace(/\.md$/i, "");

      return parseProgrammeMarkdown(content, slug);
    })
  );

  return results;
}

// VALIDATE PROGRAMME INPUT
function validateProgramme(data) {
  const days = [
    "Monday", "Tuesday", "Wednesday",
    "Thursday", "Friday", "Saturday", "Sunday"
  ];

  if (
    !data ||
    typeof data.title !== "string" ||
    !data.title.trim() ||
    data.title.length > 100
  ) {
    throw new Error("A valid programme title is required.");
  }

  if (!days.includes(data.day)) {
    throw new Error("Invalid programme broadcast day.");
  }

  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

  if (
    typeof data.start_time !== "string" ||
    !timePattern.test(data.start_time.trim()) ||
    typeof data.end_time !== "string" ||
    !timePattern.test(data.end_time.trim())
  ) {
    throw new Error("Valid programme start and end times are required (HH:MM).");
  }

  if (
    String(data.hosts || "").length > 200 ||
    String(data.description || "").length > 2000
  ) {
    throw new Error("Programme information exceeds the allowed length.");
  }

  return {
    title: data.title.trim(),
    day: data.day,
    start_time: data.start_time.trim(),
    end_time: data.end_time.trim(),
    hosts: String(data.hosts || "").trim(),
    description: String(data.description || "").trim(),
    is_active: data.is_active !== false
  };
}

// PROGRAMME API
async function handleProgrammes(request, env, pathname, cors) {
  await verifyAdmin(request, env);

  const method = request.method;

  if (pathname === "/api/programmes" && method === "GET") {
    return jsonResponse(
      await getAllProgrammes(env),
      200,
      cors
    );
  }

  if (pathname === "/api/programmes" && method === "POST") {
    const input = validateProgramme(await request.json());
    const slug = createSlug(input.title);

    if (!slug) {
      return jsonResponse(
        { error: "Could not generate programme filename." },
        400,
        cors
      );
    }

    try {
      await getProgrammeFile(slug, env);

      return jsonResponse(
        { error: "A programme with this filename already exists." },
        409,
        cors
      );
    } catch (error) {
      if (error.status !== 404) throw error;
    }

    const content = updateProgrammeMarkdown("", input);

    await saveProgrammeFile(slug, content, env);

    return jsonResponse({
      success: true,
      message: "Programme created successfully.",
      slug
    }, 201, cors);
  }

  if (pathname === "/api/programmes") {
    return jsonResponse(
      { error: "Method not allowed." },
      405,
      { ...cors, "Allow": "GET, POST" }
    );
  }

  const match = pathname.match(
    /^\/api\/programmes\/([a-z0-9-]+)$/
  );

  if (!match) {
    return jsonResponse(
      { error: "Programme endpoint not found." },
      404,
      cors
    );
  }

  const slug = decodeURIComponent(match[1]);

  if (!validateSlug(slug)) {
    return jsonResponse(
      { error: "Invalid programme filename." },
      400,
      cors
    );
  }

  const existing = await getProgrammeFile(slug, env);

  if (method === "GET") {
    return jsonResponse(
      parseProgrammeMarkdown(existing.content, slug),
      200,
      cors
    );
  }

  if (method === "PUT") {
    const input = validateProgramme(await request.json());

    const updated = updateProgrammeMarkdown(
      existing.content,
      input
    );

    await saveProgrammeFile(
      slug,
      updated,
      env,
      existing.sha
    );

    return jsonResponse({
      success: true,
      message: "Programme updated successfully.",
      slug
    }, 200, cors);
  }

  if (method === "PATCH") {
    const input = await request.json();

    if (typeof input.is_active !== "boolean") {
      return jsonResponse(
        { error: "A valid programme status is required." },
        400,
        cors
      );
    }

    const updated = updateProgrammeMarkdown(
      existing.content,
      { is_active: input.is_active }
    );

    await saveProgrammeFile(
      slug,
      updated,
      env,
      existing.sha
    );

    return jsonResponse({
      success: true,
      message: "Programme status updated.",
      slug,
      is_active: input.is_active
    }, 200, cors);
  }

  if (method === "DELETE") {
    await githubRequest(
      "/contents" + programmePath(slug),
      env,
      {
        method: "DELETE",
        body: JSON.stringify({
          message: "Delete TL TV programme: " + slug,
          sha: existing.sha,
          branch: GITHUB_BRANCH
        })
      }
    );

    return jsonResponse({
      success: true,
      message: "Programme deleted successfully.",
      slug
    }, 200, cors);
  }

  return jsonResponse(
    { error: "Method not allowed." },
    405,
    { ...cors, "Allow": "GET, PUT, PATCH, DELETE" }
  );
}

// ==========================================
// TL TV NEWS MANAGEMENT API
// ==========================================

function newsPath(slug) {
  if (!validateSlug(slug)) {
    throw new Error("Invalid news article filename.");
  }

  return "/" + NEWS_FOLDER + "/" + slug + ".md";
}

function parseNewsMarkdown(content, slug) {
  const parts = splitMarkdown(content);
  const lines = parts.yaml.split(/\r?\n/);
  const fields = {};

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(
      /^([A-Za-z0-9_-]+):(?:[ \t]*(.*))?$/
    );

    if (!match) continue;

    const key = match[1];
    const raw = match[2] ?? "";

    if (/^[|>][+-]?$/.test(raw)) {
      const collected = [];

      while (
        i + 1 < lines.length &&
        (/^\s+/.test(lines[i + 1]) || lines[i + 1] === "")
      ) {
        i++;
        collected.push(lines[i].replace(/^  /, ""));
      }

      fields[key] = raw.startsWith("|")
        ? collected.join("\n")
        : collected.join(" ");
    } else {
      fields[key] = parseYamlValue(raw);
    }
  }

  return {
    slug,
    title: fields.title || "",
    category: fields.category || "",
    date: fields.date || "",
    image: fields.image || "",
    summary: fields.summary || "",
    body: fields.body || parts.body || ""
  };
}

function serializeNewsMarkdown(data) {
  const body = String(data.body || "").replace(/\r\n/g, "\n");

  const fields = [
    "title: " + yamlValue(data.title),
    "category: " + yamlValue(data.category),
    "date: " + yamlValue(data.date),
    "image: " + yamlValue(data.image),
    "summary: " + yamlValue(data.summary)
  ];

  if (body.trim()) {
    fields.push(
      "body: |-\n" +
      body.split("\n").map(line => "  " + line).join("\n")
    );
  } else {
    fields.push('body: ""');
  }

  return "---\n" + fields.join("\n") + "\n---\n";
}

function validateNews(data) {
  const categories = [
    "Kenya",
    "World",
    "Business",
    "Sports",
    "Politics",
    "Entertainment"
  ];

  if (
    !data ||
    typeof data.title !== "string" ||
    !data.title.trim() ||
    data.title.trim().length > 180
  ) {
    throw new Error("A valid news headline is required.");
  }

  const category = String(data.category || "").trim();

  if (category && !categories.includes(category)) {
    throw new Error("Invalid news category.");
  }

  const date = String(data.date || "").trim();

  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Publication date must use YYYY-MM-DD.");
  }

  const image = String(data.image || "").trim();
  const summary = String(data.summary || "").trim();
  const body = String(data.body || "");

  if (image.length > 2000) {
    throw new Error("News image URL is too long.");
  }

  if (summary.length > 3000 || body.length > 50000) {
    throw new Error("News article content is too long.");
  }

  return {
    title: data.title.trim(),
    category,
    date,
    image,
    summary,
    body
  };
}

async function getNewsFile(slug, env) {
  const file = await githubRequest(
    "/contents" + newsPath(slug) +
    "?ref=" + GITHUB_BRANCH,
    env
  );

  if (!file || !file.content) {
    throw new Error("News article has no readable content.");
  }

  return {
    sha: file.sha,
    content: decodeBase64(file.content),
    path: file.path
  };
}

async function saveNewsFile(slug, content, env, sha = null) {
  const payload = {
    message: "Update TL TV news: " + slug,
    content: encodeBase64(content),
    branch: GITHUB_BRANCH
  };

  if (sha) payload.sha = sha;

  return githubRequest(
    "/contents" + newsPath(slug),
    env,
    {
      method: "PUT",
      body: JSON.stringify(payload)
    }
  );
}

async function getAllNews(env) {
  let files;

  try {
    files = await githubRequest(
      "/contents/" + NEWS_FOLDER +
      "?ref=" + GITHUB_BRANCH,
      env
    );
  } catch (error) {
    if (error.status === 404) return [];
    throw error;
  }

  if (!Array.isArray(files)) {
    throw new Error("GitHub returned an invalid news directory.");
  }

  const markdownFiles = files.filter(file =>
    file.type === "file" &&
    file.name.toLowerCase().endsWith(".md")
  );

  const articles = await Promise.all(
    markdownFiles.map(async file => {
      const response = await fetch(file.download_url, {
        headers: { "Cache-Control": "no-cache" }
      });

      if (!response.ok) {
        throw new Error("Could not read news article: " + file.name);
      }

      const content = await response.text();
      const slug = file.name.replace(/\.md$/i, "");

      return parseNewsMarkdown(content, slug);
    })
  );

  return articles.sort((a, b) =>
    String(b.date || "").localeCompare(String(a.date || ""))
  );
}

async function handleNews(request, env, pathname, cors) {
  await verifyAdmin(request, env);

  const method = request.method;

  if (pathname === "/api/news" && method === "GET") {
    return jsonResponse(await getAllNews(env), 200, cors);
  }

  if (pathname === "/api/news" && method === "POST") {
    const input = validateNews(await request.json());
    const slug = createSlug(input.title);

    if (!slug) {
      return jsonResponse(
        { error: "Could not generate news filename." },
        400,
        cors
      );
    }

    try {
      await getNewsFile(slug, env);

      return jsonResponse(
        { error: "An article with this filename already exists." },
        409,
        cors
      );
    } catch (error) {
      if (error.status !== 404) throw error;
    }

    await saveNewsFile(
      slug,
      serializeNewsMarkdown(input),
      env
    );

    return jsonResponse({
      success: true,
      message: "News article created successfully.",
      slug
    }, 201, cors);
  }

  if (pathname === "/api/news") {
    return jsonResponse(
      { error: "Method not allowed." },
      405,
      { ...cors, "Allow": "GET, POST" }
    );
  }

  const match = pathname.match(
    /^\/api\/news\/([a-z0-9-]+)$/
  );

  if (!match) {
    return jsonResponse(
      { error: "News endpoint not found." },
      404,
      cors
    );
  }

  const slug = decodeURIComponent(match[1]);

  if (!validateSlug(slug)) {
    return jsonResponse(
      { error: "Invalid news filename." },
      400,
      cors
    );
  }

  const existing = await getNewsFile(slug, env);

  if (method === "GET") {
    return jsonResponse(
      parseNewsMarkdown(existing.content, slug),
      200,
      cors
    );
  }

  if (method === "PUT") {
    const input = validateNews(await request.json());

    await saveNewsFile(
      slug,
      serializeNewsMarkdown(input),
      env,
      existing.sha
    );

    return jsonResponse({
      success: true,
      message: "News article updated successfully.",
      slug
    }, 200, cors);
  }

  if (method === "DELETE") {
    await githubRequest(
      "/contents" + newsPath(slug),
      env,
      {
        method: "DELETE",
        body: JSON.stringify({
          message: "Delete TL TV news: " + slug,
          sha: existing.sha,
          branch: GITHUB_BRANCH
        })
      }
    );

    return jsonResponse({
      success: true,
      message: "News article deleted successfully.",
      slug
    }, 200, cors);
  }

  return jsonResponse(
    { error: "Method not allowed." },
    405,
    { ...cors, "Allow": "GET, PUT, DELETE" }
  );
}

// ==========================================
// TL TV DIGITAL - ADMINISTRATOR MANAGEMENT
// ==========================================

const ADMIN_MANAGEMENT_ROLES = [
  "administrator",
  "editor",
  "broadcast_operator"
];

async function adminSupabaseRequest(env, path, options = {}) {
  const baseUrl = env.SUPABASE_URL.replace(/\/$/, "");
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!serviceKey) {
    throw new Error("Supabase service role key is not configured.");
  }

  const response = await fetch(baseUrl + path, {
    ...options,
    headers: {
      "apikey": serviceKey,
      "Authorization": "Bearer " + serviceKey,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  const responseText = await response.text();
  let data = {};

  try {
    data = responseText ? JSON.parse(responseText) : {};
  } catch {
    data = { message: responseText };
  }

  if (!response.ok) {
    throw new Error(
      data.msg ||
      data.message ||
      data.error_description ||
      data.error ||
      "Supabase administrator request failed (" + response.status + ")."
    );
  }

  return data;
}

// ==========================================
// TL TV AUTOMATIC BROADCAST INCIDENT SYSTEM
// ==========================================

async function recordBroadcastIncident(
  env,
  previousBroadcast,
  nextBroadcast
) {
  try {
    const incidentType = "broadcast_offline";

    // When broadcast returns LIVE, resolve any open incident.
    if (nextBroadcast.live === true) {
      const openIncidents = await adminSupabaseRequest(
        env,
        "/rest/v1/tltv_incidents" +
          "?incident_type=eq." + incidentType +
          "&status=eq.open" +
          "&select=id,started_at" +
          "&order=started_at.desc" +
          "&limit=1"
      );

      const existingIncident = Array.isArray(openIncidents)
        ? openIncidents[0]
        : null;

      if (existingIncident) {
        await adminSupabaseRequest(
          env,
          "/rest/v1/tltv_incidents?id=eq." +
            encodeURIComponent(existingIncident.id) +
            "&status=eq.open",
          {
            method: "PATCH",
            headers: {
              "Prefer": "return=representation"
            },
            body: JSON.stringify({
              status: "resolved",
              resolved_at: new Date().toISOString()
            })
          }
        );

        console.log(
          "TL TV INCIDENT RESOLVED: Broadcast is LIVE again."
        );
      }

      return;
    }

    // Only create an incident when the previous known state was LIVE.
    if (
      previousBroadcast?.live !== true ||
      nextBroadcast.live !== false
    ) {
      return;
    }

    // Check whether an open incident already exists.
    const openIncidents = await adminSupabaseRequest(
      env,
      "/rest/v1/tltv_incidents" +
        "?incident_type=eq." + incidentType +
        "&status=eq.open" +
        "&select=id,started_at" +
        "&order=started_at.desc" +
        "&limit=1"
    );

    const existingIncident = Array.isArray(openIncidents)
      ? openIncidents[0]
      : null;

    if (existingIncident) {
      console.log(
        "TL TV INCIDENT: An open broadcast incident already exists."
      );

      return;
    }

    // Create a new critical broadcast incident.
    await adminSupabaseRequest(
      env,
      "/rest/v1/tltv_incidents",
      {
        method: "POST",
        headers: {
          "Prefer": "return=representation"
        },
        body: JSON.stringify({
          incident_type: incidentType,
          severity: "critical",
          title: "TL TV Broadcast Went Offline",
          description:
            "Facebook reported that the TL TV live broadcast stopped. " +
            "The broadcast was previously confirmed as LIVE. " +
            "Video ID: " + (nextBroadcast.videoId || "Unknown"),
          status: "open",
          started_at: new Date().toISOString()
        })
      }
    );

    console.log(
      "TL TV INCIDENT CREATED: Broadcast went offline."
    );

  } catch (error) {
    // Incident recording must never break the Meta webhook.
    console.error(
      "TL TV automatic incident recording failed:",
      error
    );
  }
}

// ==========================================
// TL TV BROADCAST PC WATCHDOG
// ==========================================

const BROADCAST_PC_HEARTBEAT_KEY = "broadcast_pc_heartbeat";
const BROADCAST_PC_INCIDENT_TYPE = "broadcast_pc_offline";

// Receive a heartbeat from the dedicated broadcasting PC.
async function handleBroadcastHeartbeat(request, env, cors) {
  if (request.method !== "POST") {
    return jsonResponse(
      { error: "Method not allowed." },
      405,
      { ...cors, "Allow": "POST" }
    );
  }

  if (!env.LIVE_STATUS) {
    return jsonResponse(
      { error: "LIVE_STATUS KV binding is missing." },
      500,
      cors
    );
  }

  const secret = env.BROADCAST_HEARTBEAT_SECRET;

  if (!secret) {
    return jsonResponse(
      { error: "Broadcast watchdog secret is not configured." },
      500,
      cors
    );
  }

  const authorization = request.headers.get("Authorization") || "";

  if (authorization !== "Bearer " + secret) {
    return jsonResponse(
      { error: "Invalid watchdog authentication." },
      401,
      cors
    );
  }

  let body;

  try {
    body = await request.json();
  } catch {
    return jsonResponse(
      { error: "Invalid JSON heartbeat." },
      400,
      cors
    );
  }

  if (typeof body.vmixRunning !== "boolean") {
    return jsonResponse(
      { error: "A valid vMix running status is required." },
      400,
      cors
    );
  }

  const heartbeat = {
    deviceId: "tltv-broadcast-pc",
    vmixRunning: body.vmixRunning,
    lastSeen: new Date().toISOString()
  };

  await env.LIVE_STATUS.put(
    BROADCAST_PC_HEARTBEAT_KEY,
    JSON.stringify(heartbeat)
  );

  return jsonResponse({
    success: true,
    message: "Broadcast PC heartbeat received.",
    heartbeat
  }, 200, cors);
}
const ONESIGNAL_APP_ID = "a6c73bf6-0b25-4e7a-b2df-dc0b974a9037";

async function sendTLTVBroadcastPush(env, title, message, eventKey) {
  try {
    if (!env.ONESIGNAL_REST_API_KEY) {
      console.error("OneSignal REST API key is missing.");
      return;
    }

    const response = await fetch(
      "https://api.onesignal.com/notifications",
      {
        method: "POST",
        headers: {
          "Authorization": "Key " + env.ONESIGNAL_REST_API_KEY,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          app_id: ONESIGNAL_APP_ID,
          target_channel: "push",
          included_segments: ["Subscribed Users"],
          headings: {
            en: title
          },
          contents: {
            en: message
          },
          data: {
            event: eventKey
          }
        })
      }
    );

    const result = await response.json().catch(() => ({}));

    if (!response.ok || !result.id) {
      console.error("OneSignal notification failed:", result);
      return;
    }

    console.log(
      "TL TV push accepted:",
      result.id,
      "Recipients:",
      result.recipients
    );

  } catch (error) {
    console.error("TL TV OneSignal error:", error);
  }
}
// Check the broadcasting PC and create or resolve incidents.
async function checkBroadcastPcWatchdog(env) {
  if (!env.LIVE_STATUS) {
    throw new Error("LIVE_STATUS KV binding is missing.");
  }

  const saved = await env.LIVE_STATUS.get(
    BROADCAST_PC_HEARTBEAT_KEY
  );

  // Never create an outage before the PC has been registered.
  if (!saved) return;

  let heartbeat;

  try {
    heartbeat = JSON.parse(saved);
  } catch {
    throw new Error("Broadcast PC heartbeat data is invalid.");
  }

  const lastSeen = new Date(heartbeat.lastSeen).getTime();

  if (!Number.isFinite(lastSeen)) {
    throw new Error("Broadcast PC heartbeat timestamp is invalid.");
  }

  // Allow three minutes without a heartbeat.
  const heartbeatExpired =
    Date.now() - lastSeen > 180000;

  const vmixStopped = heartbeat.vmixRunning !== true;

  const isOffline = heartbeatExpired || vmixStopped;

  const openIncidents = await adminSupabaseRequest(
    env,
    "/rest/v1/tltv_incidents" +
      "?incident_type=eq." + BROADCAST_PC_INCIDENT_TYPE +
      "&status=eq.open" +
      "&select=id" +
      "&order=started_at.desc" +
      "&limit=1"
  );

  const existingIncident = Array.isArray(openIncidents)
    ? openIncidents[0]
    : null;

  // PC or vMix has failed.
  if (isOffline) {
    if (existingIncident) return;

    const reason = heartbeatExpired
      ? "The broadcasting computer has stopped sending heartbeat signals for more than three minutes."
      : "The broadcasting computer is online, but the vMix process is not running.";

    await adminSupabaseRequest(
      env,
      "/rest/v1/tltv_incidents",
      {
        method: "POST",
        headers: {
          "Prefer": "return=representation"
        },
        body: JSON.stringify({
          incident_type: BROADCAST_PC_INCIDENT_TYPE,
          severity: "critical",
          title: "TL TV Broadcasting Computer Offline",
          description: reason,
          status: "open",
          started_at: new Date().toISOString()
        })
      }
    );

    console.log("TL TV BROADCAST PC INCIDENT CREATED:", reason);
await sendTLTVBroadcastPush(
  env,
  "TL TV Broadcast Offline",
  reason,
  "broadcast_pc_offline"
);
    return;
  }

  // Computer has recovered and vMix is running.
  if (existingIncident) {
    await adminSupabaseRequest(
      env,
      "/rest/v1/tltv_incidents?id=eq." +
        encodeURIComponent(existingIncident.id) +
        "&status=eq.open",
      {
        method: "PATCH",
        headers: {
          "Prefer": "return=representation"
        },
        body: JSON.stringify({
          status: "resolved",
          resolved_at: new Date().toISOString()
        })
      }
    );

    console.log("TL TV BROADCAST PC INCIDENT RESOLVED.");
    await sendTLTVBroadcastPush(
  env,
  "TL TV Broadcast Restored",
  "The broadcasting computer is back online and vMix is running again.",
  "broadcast_pc_restored"
);
  }
}

// ==========================================
// TL TV SUPER ADMINISTRATOR MANAGEMENT
// ==========================================

async function verifySuperAdmin(request, env) {
  const user = await verifyAdmin(request, env);

  const rows = await adminSupabaseRequest(
    env,
    "/rest/v1/tltv_admin_roles?user_id=eq." +
      encodeURIComponent(user.id) +
      "&select=user_id,role"
  );

  if (
    !Array.isArray(rows) ||
    !rows.some(row => row.role === "super_admin")
  ) {
    const error = new Error("Super administrator permission is required.");
    error.status = 403;
    throw error;
  }

  return user;
}

async function getAdminRoleRows(env) {
  return await adminSupabaseRequest(
    env,
    "/rest/v1/tltv_admin_roles?select=user_id,role"
  );
}

async function getAuthUsers(env) {
  const result = await adminSupabaseRequest(
    env,
    "/auth/v1/admin/users?page=1&per_page=1000"
  );

  return result.users || [];
}

async function handleAdminUsers(request, env, pathname, cors) {
  await verifySuperAdmin(request, env);

  const method = request.method;

  if (pathname === "/api/admin/users" && method === "GET") {
    const [roles, users] = await Promise.all([
      getAdminRoleRows(env),
      getAuthUsers(env)
    ]);

    const usersById = new Map(users.map(user => [user.id, user]));

    const administrators = roles.map(record => {
      const user = usersById.get(record.user_id);

      return {
        user_id: record.user_id,
        email: user?.email || "Unknown email",
        role: record.role,
        confirmed: Boolean(
          user?.email_confirmed_at ||
          user?.confirmed_at
        ),
        last_sign_in_at: user?.last_sign_in_at || null
      };
    });

    administrators.sort((a, b) =>
      a.email.localeCompare(b.email)
    );

    return jsonResponse(
      { success: true, administrators },
      200,
      cors
    );
  }

  if (pathname === "/api/admin/users/invite" && method === "POST") {
    const body = await request.json();
    const email = String(body.email || "").trim().toLowerCase();
    const role = String(body.role || "");

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse(
        { error: "Enter a valid email address." },
        400,
        cors
      );
    }

    if (!ADMIN_MANAGEMENT_ROLES.includes(role)) {
      return jsonResponse(
        { error: "Invalid administrator role." },
        400,
        cors
      );
    }

    const redirectTo =
      "https://tltvkenya.co.ke/admin/accept-invite.html";

    const invited = await adminSupabaseRequest(
      env,
      "/auth/v1/invite?redirect_to=" + encodeURIComponent(redirectTo),
      {
        method: "POST",
        body: JSON.stringify({
          email,
          data: {
            tltv_role: role
          }
        })
      }
    );

    const invitedUserId = invited.id || invited.user?.id;

    if (!invitedUserId) {
      throw new Error(
        "Invitation was sent, but Supabase did not return the new user ID."
      );
    }

    await adminSupabaseRequest(
      env,
      "/rest/v1/tltv_admin_roles?on_conflict=user_id",
      {
        method: "POST",
        headers: {
          "Prefer": "resolution=merge-duplicates,return=minimal"
        },
        body: JSON.stringify({
          user_id: invitedUserId,
          role
        })
      }
    );

    return jsonResponse({
      success: true,
      message: "Invitation sent successfully to " + email + "."
    }, 200, cors);
  }

  const match = pathname.match(
    /^\/api\/admin\/users\/([0-9a-f-]{36})$/i
  );

  if (match && (method === "PATCH" || method === "DELETE")) {
    const targetUserId = match[1];

    const targetRows = await adminSupabaseRequest(
      env,
      "/rest/v1/tltv_admin_roles?user_id=eq." +
        encodeURIComponent(targetUserId) +
        "&select=user_id,role"
    );

    if (!targetRows.length) {
      return jsonResponse(
        { error: "Administrator not found." },
        404,
        cors
      );
    }

    const targetRole = targetRows[0].role;

    if (targetRole === "super_admin") {
      return jsonResponse({
        error: "Super administrator accounts are protected."
      }, 403, cors);
    }

    if (method === "PATCH") {
      const body = await request.json();
      const newRole = String(body.role || "");

      if (!ADMIN_MANAGEMENT_ROLES.includes(newRole)) {
        return jsonResponse(
          { error: "Invalid administrator role." },
          400,
          cors
        );
      }

      await adminSupabaseRequest(
        env,
        "/rest/v1/tltv_admin_roles?user_id=eq." +
          encodeURIComponent(targetUserId),
        {
          method: "PATCH",
          headers: {
            "Prefer": "return=representation"
          },
          body: JSON.stringify({ role: newRole })
        }
      );

      return jsonResponse({
        success: true,
        message: "Administrator role updated successfully."
      }, 200, cors);
    }

    if (method === "DELETE") {
      await adminSupabaseRequest(
        env,
        "/rest/v1/tltv_admin_roles?user_id=eq." +
          encodeURIComponent(targetUserId),
        {
          method: "DELETE",
          headers: {
            "Prefer": "return=representation"
          }
        }
      );

      return jsonResponse({
        success: true,
        message: "Administrator access revoked successfully."
      }, 200, cors);
    }
  }

  return jsonResponse(
    { error: "Administrator endpoint not found." },
    404,
    cors
  );
}

// ==========================================
// TL TV DIGITAL - INCIDENT CENTRE API
// ==========================================

async function handleAdminIncidents(request, env, pathname, cors) {
  await verifyAdmin(request, env);

  if (pathname !== "/api/admin/incidents") {
    return jsonResponse(
      { error: "Incident endpoint not found." },
      404,
      cors
    );
  }

  if (request.method === "GET") {
    const incidents = await adminSupabaseRequest(
      env,
      "/rest/v1/tltv_incidents" +
        "?select=id,incident_type,severity,title,description,status,started_at,resolved_at,created_at" +
        "&order=started_at.desc" +
        "&limit=25"
    );

    return jsonResponse({
      success: true,
      count: incidents.length,
      incidents
    }, 200, cors);
  }

  if (request.method === "POST") {
    const body = await request.json();

    if (body.action === "test") {
      const created = await adminSupabaseRequest(
        env,
        "/rest/v1/tltv_incidents",
        {
          method: "POST",
          headers: {
            "Prefer": "return=representation"
          },
          body: JSON.stringify({
            incident_type: "system_test",
            severity: "info",
            title: "TL TV Incident Centre Test",
            description: "This is a test incident created by an authenticated administrator. It does not indicate that the broadcast has stopped.",
            status: "open",
            started_at: new Date().toISOString()
          })
        }
      );

      return jsonResponse({
        success: true,
        message: "Test incident created.",
        incident: Array.isArray(created) ? created[0] : created
      }, 201, cors);
    }

    if (body.action === "resolve") {
      if (!body.id) {
        return jsonResponse({
          error: "Incident ID is required."
        }, 400, cors);
      }

      const resolved = await adminSupabaseRequest(
        env,
        "/rest/v1/tltv_incidents?id=eq." +
          encodeURIComponent(body.id) +
          "&status=eq.open",
        {
          method: "PATCH",
          headers: {
            "Prefer": "return=representation"
          },
          body: JSON.stringify({
            status: "resolved",
            resolved_at: new Date().toISOString()
          })
        }
      );

      return jsonResponse({
        success: true,
        message: "Incident resolved.",
        incident: Array.isArray(resolved) ? resolved[0] : resolved
      }, 200, cors);
    }

    return jsonResponse({
      error: "Invalid incident action."
    }, 400, cors);
  }

  return jsonResponse({
    error: "Method not allowed."
  }, 405, {
    ...cors,
    "Allow": "GET, POST"
  });
}
// ==========================================
// TL TV EMERGENCY BROADCAST SYSTEM
// ==========================================

const DEFAULT_EMERGENCY = {
  active: false,
  headline: "",
  message: "",
  priority: "CRITICAL",
  updatedAt: null,
  updatedBy: null
};

async function verifyEmergencyPermission(request, env) {
  const user = await verifyAdmin(request, env);

  const rows = await adminSupabaseRequest(
    env,
    "/rest/v1/tltv_admin_roles?user_id=eq." +
      encodeURIComponent(user.id) +
      "&select=role"
  );

  const allowedEmergencyRoles = [
    "super_admin",
    "administrator",
    "broadcast_operator"
  ];

  const hasPermission = Array.isArray(rows) &&
    rows.some(row => allowedEmergencyRoles.includes(row.role));

  if (!hasPermission) {
    const error = new Error(
      "You do not have permission to control Emergency Broadcast."
    );
    error.status = 403;
    throw error;
  }

  return user;
}

async function handleEmergencyBroadcast(request, env, cors) {
  if (!env.LIVE_STATUS) {
    return jsonResponse(
      { error: "LIVE_STATUS KV binding is missing." },
      500,
      cors
    );
  }

  if (request.method !== "GET" && request.method !== "POST") {
    return jsonResponse(
      { error: "Method not allowed." },
      405,
      { ...cors, "Allow": "GET, POST" }
    );
  }

  const user = await verifyEmergencyPermission(request, env);

  if (request.method === "GET") {
    const saved = await env.LIVE_STATUS.get("emergency");

    let emergency = DEFAULT_EMERGENCY;

    if (saved) {
      try {
        emergency = {
          ...DEFAULT_EMERGENCY,
          ...JSON.parse(saved)
        };
      } catch {
        throw new Error("Saved emergency broadcast data is invalid.");
      }
    }

    return jsonResponse(
      { success: true, emergency },
      200,
      cors
    );
  }

  let body;

  try {
    body = await request.json();
  } catch {
    return jsonResponse(
      { error: "Invalid JSON request." },
      400,
      cors
    );
  }

  const action = String(body.action || "").toLowerCase();

  if (action === "deactivate") {
    const emergency = {
      ...DEFAULT_EMERGENCY,
      active: false,
      updatedAt: new Date().toISOString(),
      updatedBy: user.email || user.id
    };

    await env.LIVE_STATUS.put(
      "emergency",
      JSON.stringify(emergency)
    );

    return jsonResponse({
      success: true,
      message: "Emergency Broadcast deactivated.",
      emergency
    }, 200, cors);
  }

  if (action !== "activate") {
    return jsonResponse(
      { error: "Action must be activate or deactivate." },
      400,
      cors
    );
  }

  const headline = String(body.headline || "").trim();
  const message = String(body.message || "").trim();
  const priority = String(body.priority || "CRITICAL").toUpperCase();

  if (!headline || headline.length > 120) {
    return jsonResponse(
      { error: "Enter an emergency headline of up to 120 characters." },
      400,
      cors
    );
  }

  if (!message || message.length > 2000) {
    return jsonResponse(
      { error: "Enter an emergency message of up to 2,000 characters." },
      400,
      cors
    );
  }

  if (!["CRITICAL", "HIGH", "NORMAL"].includes(priority)) {
    return jsonResponse(
      { error: "Invalid emergency priority." },
      400,
      cors
    );
  }

  const emergency = {
    active: true,
    headline,
    message,
    priority,
    updatedAt: new Date().toISOString(),
    updatedBy: user.email || user.id
  };

  await env.LIVE_STATUS.put(
    "emergency",
    JSON.stringify(emergency)
  );

  return jsonResponse({
    success: true,
    message: "Emergency Broadcast activated successfully.",
    emergency
  }, 200, cors);
}

// ==========================================
// TL TV PUBLIC LIVE CHAT API
// ==========================================

async function handlePublicChat(request, env, cors) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return jsonResponse(
      { error: "Chat database connection is not configured." },
      500,
      cors
    );
  }

  const baseUrl = env.SUPABASE_URL.trim().replace(/\/+$/, "");
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY.trim();

  const headers = {
    "apikey": serviceKey,
    "Authorization": "Bearer " + serviceKey,
    "Content-Type": "application/json",
    "Accept": "application/json"
  };

  // LOAD PUBLIC CHAT MESSAGES
  if (request.method === "GET") {
    const chatUrl = new URL(
      baseUrl + "/rest/v1/live_chat_messages"
    );

    chatUrl.searchParams.set(
      "select",
      "id,display_name,message,created_at"
    );
    chatUrl.searchParams.set("order", "created_at.desc");
    chatUrl.searchParams.set("limit", "100");

    const response = await fetch(chatUrl.toString(), {
      method: "GET",
      headers
    });

    if (!response.ok) {
      const details = await response.text();
      console.error("Chat loading failed:", details);

      return jsonResponse(
        { error: "Unable to load live chat messages." },
        502,
        cors
      );
    }

    const messages = await response.json();

    // Display oldest to newest.
    messages.reverse();

    return jsonResponse(messages, 200, cors);
  }

  // SEND PUBLIC CHAT MESSAGE
  if (request.method === "POST") {
    let body;

    try {
      body = await request.json();
    } catch {
      return jsonResponse(
        { error: "Invalid message request." },
        400,
        cors
      );
    }

    const displayName = String(body.display_name || "").trim();
    const message = String(body.message || "").trim();

    if (!displayName || displayName.length > 40) {
      return jsonResponse(
        { error: "Enter a name of 1–40 characters." },
        400,
        cors
      );
    }

    if (!message || message.length > 500) {
      return jsonResponse(
        { error: "Message must contain 1–500 characters." },
        400,
        cors
      );
    }

    const response = await fetch(
      baseUrl + "/rest/v1/live_chat_messages",
      {
        method: "POST",
        headers: {
          ...headers,
          "Prefer": "return=representation"
        },
        body: JSON.stringify({
          display_name: displayName,
          message: message
        })
      }
    );

    if (!response.ok) {
      const details = await response.text();
      console.error("Chat sending failed:", details);

      return jsonResponse(
        { error: "Unable to send your message." },
        502,
        cors
      );
    }

    const saved = await response.json();

    return jsonResponse({
      success: true,
      message: Array.isArray(saved) ? saved[0] : saved
    }, 201, cors);
  }

  return jsonResponse(
    { error: "Method not allowed." },
    405,
    { ...cors, "Allow": "GET, POST, OPTIONS" }
  );
}

// ==========================================
// MAIN CLOUDFLARE WORKER
// ==========================================

export default {
  async scheduled(controller, env) {
    try {
      await checkBroadcastPcWatchdog(env);
    } catch (error) {
      console.error("TL TV watchdog scheduled check failed:", error);
    }
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const cors = getCorsHeaders(request);

    try {
      // API PREFLIGHT
      if (
        pathname.startsWith("/api/") &&
        request.method === "OPTIONS"
      ) {
        return new Response(null, {
          status: 204,
          headers: cors
        });
      }

      // PUBLIC LIVE CHAT API
      if (pathname === "/api/chat") {
        try {
          return await handlePublicChat(
            request,
            env,
            cors
          );
        } catch (error) {
          console.error("Public chat API error:", error);

          return jsonResponse(
            {
              error: error.message || "Live chat failed."
            },
            error.status || 500,
            cors
          );
        }
      }

      // PUBLIC PROGRAMMES AND NEWS
      if (
        pathname === "/api/public/programmes" ||
        pathname === "/api/public/news"
      ) {
        if (request.method !== "GET") {
          return jsonResponse(
            { error: "Method not allowed." },
            405,
            { ...cors, "Allow": "GET" }
          );
        }

        if (pathname === "/api/public/programmes") {
          const programmes = await getAllProgrammes(env);

          const published = programmes
            .filter(programme => programme.is_active === true)
            .map(programme => ({
              slug: programme.slug,
              title: programme.title,
              day: programme.day,
              start_time: programme.start_time,
              end_time: programme.end_time,
              hosts: programme.hosts,
              description: programme.description
            }));

          return jsonResponse({
            success: true,
            count: published.length,
            programmes: published
          }, 200, cors);
        }

        const articles = await getAllNews(env);

        const publishedNews = articles.map(article => ({
          slug: article.slug,
          title: article.title,
          category: article.category,
          date: article.date,
          image: article.image,
          summary: article.summary
        }));

        return jsonResponse({
          success: true,
          count: publishedNews.length,
          news: publishedNews
        }, 200, cors);
      }

      // EMERGENCY BROADCAST ADMIN API
      if (pathname === "/api/admin/emergency-broadcast") {
        try {
          return await handleEmergencyBroadcast(
            request,
            env,
            cors
          );
        } catch (error) {
          console.error("Emergency Broadcast API error:", error);

          return jsonResponse(
            {
              error: error.message ||
                "Emergency Broadcast operation failed."
            },
            error.status || 500,
            cors
          );
        }
      }

      // INCIDENT CENTRE API
      if (pathname === "/api/admin/incidents") {
        try {
          return await handleAdminIncidents(
            request,
            env,
            pathname,
            cors
          );
        } catch (error) {
          console.error("Incident Centre API error:", error);

          return jsonResponse(
            {
              error: error.message || "Unable to load incidents."
            },
            error.status || 500,
            cors
          );
        }
      }

      // ADMINISTRATOR MANAGEMENT
      if (
        pathname === "/api/admin/users" ||
        pathname.startsWith("/api/admin/users/")
      ) {
        return await handleAdminUsers(
          request,
          env,
          pathname,
          cors
        );
      }

      // NEWS MANAGEMENT API
      if (
        pathname === "/api/news" ||
        pathname.startsWith("/api/news/")
      ) {
        return await handleNews(
          request,
          env,
          pathname,
          cors
        );
      }

      // FACEBOOK DATA DELETION STATUS
      if (pathname === "/api/data-deletion-status") {
        if (request.method !== "GET") {
          return jsonResponse(
            { error: "Method not allowed." },
            405,
            cors
          );
        }

        if (!env.LIVE_STATUS) {
          return jsonResponse(
            { error: "LIVE_STATUS KV binding is missing." },
            500,
            cors
          );
        }

        const code = url.searchParams.get("code");

        if (!code || !/^[A-F0-9]{32}$/.test(code)) {
          return jsonResponse(
            { error: "Invalid confirmation code." },
            400,
            cors
          );
        }

        const saved = await env.LIVE_STATUS.get(
          "deletion:" + code
        );

        if (!saved) {
          return jsonResponse(
            { error: "Request not found." },
            404,
            cors
          );
        }

        return jsonResponse(JSON.parse(saved), 200, cors);
      }

      // FACEBOOK DATA DELETION CALLBACK
      if (pathname === "/api/data-deletion") {
        if (request.method !== "POST") {
          return jsonResponse(
            { error: "Method not allowed. Use POST." },
            405,
            { ...cors, "Allow": "POST" }
          );
        }

        if (!env.LIVE_STATUS) {
          return jsonResponse(
            { error: "LIVE_STATUS KV binding is missing." },
            500,
            cors
          );
        }

        let form;

        try {
          form = await request.formData();
        } catch {
          return jsonResponse(
            { error: "Invalid request format." },
            400,
            cors
          );
        }

        const signedRequest = form.get("signed_request");

        const payload = await verifyDeletionRequest(
          signedRequest,
          env.META_APP_SECRET
        );

        if (!payload) {
          return jsonResponse(
            { error: "Invalid signed request." },
            400,
            cors
          );
        }

        const code = crypto.randomUUID()
          .replace(/-/g, "")
          .toUpperCase();

        await env.LIVE_STATUS.put(
          "deletion:" + code,
          JSON.stringify({
            status: "completed",
            message: "No Facebook user profile data is stored by this Worker.",
            confirmation_code: code,
            completed_at: new Date().toISOString()
          }),
          { expirationTtl: 7776000 }
        );

        return jsonResponse({
          url: url.origin +
            "/api/data-deletion-status?code=" + code,
          confirmation_code: code
        }, 200, cors);
      }
// BROADCAST PC HEARTBEAT API
if (pathname === "/api/broadcast/heartbeat") {
  try {
    return await handleBroadcastHeartbeat(
      request,
      env,
      cors
    );
  } catch (error) {
    console.error("Broadcast heartbeat error:", error);

    return jsonResponse(
      { error: error.message || "Heartbeat failed." },
      error.status || 500,
      cors
    );
  }
}
      // PUBLIC FACEBOOK LIVE STATUS
      if (pathname === "/api/live-status") {
        if (request.method !== "GET") {
          return jsonResponse(
            { error: "Method not allowed." },
            405,
            cors
          );
        }

        if (!env.LIVE_STATUS) {
          return jsonResponse(
            { error: "LIVE_STATUS KV binding is missing." },
            500,
            cors
          );
        }

        const [savedBroadcast, savedEmergency] = await Promise.all([
          env.LIVE_STATUS.get("broadcast"),
          env.LIVE_STATUS.get("emergency")
        ]);

        let broadcast = {
          live: false,
          status: "OFF_AIR",
          videoId: null
        };

        let emergency = { ...DEFAULT_EMERGENCY };

        if (savedBroadcast) {
          try {
            broadcast = JSON.parse(savedBroadcast);
          } catch {
            console.error("Saved broadcast status is invalid.");
          }
        }

        if (savedEmergency) {
          try {
            emergency = {
              ...DEFAULT_EMERGENCY,
              ...JSON.parse(savedEmergency)
            };
          } catch {
            console.error("Saved emergency status is invalid.");
          }
        }

        return jsonResponse({
          ...broadcast,
          emergency
        }, 200, cors);
      }

      // META WEBHOOK VERIFICATION
      if (
        pathname === "/api/meta-webhook" &&
        request.method === "GET"
      ) {
        const mode = url.searchParams.get("hub.mode");
        const token = url.searchParams.get("hub.verify_token");
        const challenge = url.searchParams.get("hub.challenge");

        if (
          mode === "subscribe" &&
          token === env.WEBHOOK_VERIFY_TOKEN &&
          challenge
        ) {
          return new Response(challenge, {
            status: 200,
            headers: {
              "Content-Type": "text/plain",
              ...cors
            }
          });
        }

        return new Response("Verification failed", {
          status: 403,
          headers: cors
        });
      }

      // META WEBHOOK EVENTS AND AUTOMATIC INCIDENT DETECTION
      if (
        pathname === "/api/meta-webhook" &&
        request.method === "POST"
      ) {
        if (!env.LIVE_STATUS) {
          return new Response(
            "LIVE_STATUS KV binding is missing",
            {
              status: 500,
              headers: cors
            }
          );
        }

        const body = await request.text();

        const valid = await verifySignature(
          body,
          request.headers.get("x-hub-signature-256"),
          env.META_APP_SECRET
        );

        if (!valid) {
          return new Response("Invalid signature", {
            status: 401,
            headers: cors
          });
        }

        let payload;

        try {
          payload = JSON.parse(body);
        } catch {
          return new Response("Invalid JSON", {
            status: 400,
            headers: cors
          });
        }

        if (payload.object === "page") {
          for (const entry of payload.entry || []) {
            for (const change of entry.changes || []) {
              if (change.field !== "live_videos") continue;

              const video = change.value || {};

              const status = String(
                video.status || ""
              ).toUpperCase();

              // Recognised Facebook live status values.
              const liveStatuses = [
                "LIVE_NOW"
              ];

              const offlineStatuses = [
                "VOD",
                "LIVE_STOPPED",
                "LIVE_COMPLETE",
                "ENDED",
                "STOPPED",
                "OFF_AIR"
              ];

              const isLive = liveStatuses.includes(status);
              const isOffline = offlineStatuses.includes(status);

              // Ignore unknown statuses instead of falsely
              // marking a broadcast as offline.
              if (!isLive && !isOffline) {
                console.log(
                  "Ignoring unrecognised Facebook live status:",
                  status || "EMPTY"
                );
                continue;
              }

              // Read previous broadcast state.
              const savedPrevious = await env.LIVE_STATUS.get(
                "broadcast"
              );

              let previousBroadcast = null;

              if (savedPrevious) {
                try {
                  previousBroadcast = JSON.parse(savedPrevious);
                } catch {
                  console.error(
                    "Previous broadcast status could not be parsed."
                  );
                }
              }

              // Build the next broadcast state.
              const nextBroadcast = {
                live: isLive,
                status: isLive ? "LIVE" : "OFF_AIR",
                videoId: video.id || null,
                updatedAt: new Date().toISOString()
              };

              // Create or resolve incident when required.
              await recordBroadcastIncident(
                env,
                previousBroadcast,
                nextBroadcast
              );

              // Always update public status, even if incident
              // recording fails.
              await env.LIVE_STATUS.put(
                "broadcast",
                JSON.stringify(nextBroadcast)
              );

              console.log(
                "TL TV broadcast status updated:",
                nextBroadcast.status,
                "Video:",
                nextBroadcast.videoId || "Unknown"
              );
            }
          }
        }

        return new Response("EVENT_RECEIVED", {
          status: 200,
          headers: cors
        });
      }

      // PROGRAMME MANAGEMENT API
      if (
        pathname === "/api/programmes" ||
        pathname.startsWith("/api/programmes/")
      ) {
        try {
          return await handleProgrammes(
            request,
            env,
            pathname,
            cors
          );
        } catch (error) {
          console.error("Programme API error:", error);

          const status = error.status || 500;

          return jsonResponse(
            {
              error: status === 500 && !error.status
                ? "Programme operation failed: " + error.message
                : error.message
            },
            status,
            cors
          );
        }
      }

      // WEBSITE FILES
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }

      return new Response("TL TV Live Worker is running", {
        status: 200,
        headers: cors
      });

    } catch (error) {
      console.error("Worker error:", error);

      return jsonResponse(
        { error: error.message || "Internal Worker error." },
        error.status || 500,
        cors
      );
    }
  }
};
