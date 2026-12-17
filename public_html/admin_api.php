<?php
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Auth-Token');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

if (is_file(__DIR__ . '/config.local.php')) {
    require_once __DIR__ . '/config.local.php';
}

$SUPER_ADMIN_EMAIL = 'agenciaafricaweb@gmail.com';
$dataDir = __DIR__ . '/.data';
if (!is_dir($dataDir)) @mkdir($dataDir, 0755, true);
if (is_dir($dataDir) && !is_file($dataDir . '/.htaccess')) {
    @file_put_contents($dataDir . '/.htaccess', "Require all denied\nDeny from all\n");
}
$dbFile = $dataDir . '/africa_claw.sqlite';

try {
    $pdo = new PDO('sqlite:' . $dbFile);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

    // Ensure base tables exist
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS plans (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            slug TEXT NOT NULL UNIQUE,
            price_brl REAL DEFAULT 0,
            max_tokens INTEGER DEFAULT 8192,
            daily_limit INTEGER DEFAULT 100,
            active INTEGER DEFAULT 1,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS models_catalog (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            model_id TEXT NOT NULL UNIQUE,
            display_name TEXT NOT NULL,
            provider TEXT NOT NULL,
            base_url TEXT DEFAULT '',
            is_free INTEGER DEFAULT 1,
            enabled INTEGER DEFAULT 1,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY,
            value TEXT DEFAULT '',
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS licenses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL UNIQUE,
            plan_id INTEGER NOT NULL,
            user_email TEXT DEFAULT '',
            status TEXT DEFAULT 'available',
            expires_at TEXT DEFAULT '',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    ");

    // Safe column migrations on users
    $cols = array_column($pdo->query("PRAGMA table_info(users)")->fetchAll(PDO::FETCH_ASSOC), 'name');
    foreach ([
        'role' => "TEXT DEFAULT 'user'",
        'plan_id' => "INTEGER DEFAULT 1",
        'status' => "TEXT DEFAULT 'active'",
        'license_key' => "TEXT DEFAULT ''",
        'expires_at' => "TEXT DEFAULT ''"
    ] as $c => $def) {
        if (!in_array($c, $cols, true)) {
            $pdo->exec("ALTER TABLE users ADD COLUMN $c $def");
        }
    }

    // Classificação indicativa e liberdade no catálogo de modelos
    $mcols = array_column($pdo->query("PRAGMA table_info(models_catalog)")->fetchAll(PDO::FETCH_ASSOC), 'name');
    foreach ([
        'rating' => "TEXT DEFAULT 'L'",
        'freedom' => "INTEGER DEFAULT 0",
        'tags' => "TEXT DEFAULT ''",
    ] as $c => $def) {
        if (!in_array($c, $mcols, true)) {
            $pdo->exec("ALTER TABLE models_catalog ADD COLUMN $c $def");
        }
    }

    // Ensure super admin always has admin role
    $pdo->prepare("UPDATE users SET role = 'admin' WHERE lower(email) = ?")->execute([$SUPER_ADMIN_EMAIL]);

    // Seed default plans if empty
    if ((int)$pdo->query("SELECT COUNT(*) FROM plans")->fetchColumn() === 0) {
        $pdo->exec("
            INSERT INTO plans (name, slug, price_brl, max_tokens, daily_limit, active) VALUES
            ('Free', 'free', 0, 8192, 50, 1),
            ('Pro', 'pro', 49.90, 16384, 500, 1),
            ('Enterprise', 'enterprise', 199.00, 32768, 5000, 1);
        ");
    }

    // Seed default models if empty
    if ((int)$pdo->query("SELECT COUNT(*) FROM models_catalog")->fetchColumn() === 0) {
        $pdo->exec("
            INSERT INTO models_catalog (model_id, display_name, provider, base_url, is_free, enabled) VALUES
            ('gemini-2.5-flash', 'Gemini 2.5 Flash (Free)', 'gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', 1, 1),
            ('gemini-2.5-flash-lite', 'Gemini 2.5 Flash-Lite (Free)', 'gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', 1, 1),
            ('llama-3.3-70b-versatile', 'Llama 3.3 70B (Groq Free)', 'groq', 'https://api.groq.com/openai/v1', 1, 1),
            ('meta-llama/llama-3.3-70b-instruct:free', 'Llama 3.3 70B (OpenRouter Free)', 'openrouter', 'https://openrouter.ai/api/v1', 1, 1),
            ('openhands/claude-sonnet-4-5', 'OpenHands · Claude Sonnet 4.5', 'openhands', 'https://llm-proxy.app.all-hands.dev/v1', 0, 1);
        ");
    }
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => $e->getMessage()]);
    exit;
}

$action = $_GET['action'] ?? '';
if ($action === 'ping') {
    echo json_encode(['ok' => true, 'admin_email' => $SUPER_ADMIN_EMAIL]);
    exit;
}

function get_token() {
    $t = trim($_SERVER['HTTP_X_AUTH_TOKEN'] ?? '');
    if ($t === '' && !empty($_SERVER['HTTP_AUTHORIZATION']) && preg_match('/Bearer\s+(.+)/i', $_SERVER['HTTP_AUTHORIZATION'], $m)) {
        $t = trim($m[1]);
    }
    return $t;
}

function require_admin(PDO $pdo, string $superEmail) {
    $token = get_token();
    if ($token === '') {
        http_response_code(401);
        echo json_encode(['ok' => false, 'error' => 'Faça login como administrador']);
        exit;
    }
    $stmt = $pdo->prepare("SELECT u.id, u.name, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?");
    $stmt->execute([$token]);
    $u = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$u) {
        http_response_code(401);
        echo json_encode(['ok' => false, 'error' => 'Sessão inválida']);
        exit;
    }
    if (strtolower($u['email']) !== $superEmail && ($u['role'] ?? 'user') !== 'admin') {
        http_response_code(403);
        echo json_encode(['ok' => false, 'error' => 'Acesso restrito ao administrador geral (' . $superEmail . ')']);
        exit;
    }
    return $u;
}

/**
 * Classificação indicativa e "sem barreiras" de um modelo, derivadas de
 * metadados públicos (id, nome, descrição): quanto menos filtros o modelo
 * aplica, maior a liberdade e a classificação etária.
 */
function classify_model(string $id, string $name, string $desc, bool $free, array $modalities, int $freedomFloor = 0): array {
    $t = ' ' . strtolower($id . ' ' . $name . ' ' . $desc) . ' ';

    // [regex, peso, marcador] — peso positivo = menos barreiras/filtros
    $rules = [
        ['/\bnsfw\b/', 34, 'nsfw'],
        ['/\bhentai\b/', 34, 'hentai'],
        ['/uncensored/', 32, 'uncensored'],
        ['/abliterated/', 32, 'abliterated'],
        ['/derestricted/', 30, 'derestricted'],
        ['/obliterated/', 28, 'obliterated'],
        ['/\bunfiltered\b/', 26, 'unfiltered'],
        ['/\berotic/', 30, 'erotic'],
        ['/\bexplicit\b/', 26, 'explicit'],
        ['/\bvenice\b/', 30, 'venice'],
        ['/\bdolphin\b/', 26, 'dolphin'],
        ['/\bpygmalion\b/', 26, 'pygmalion'],
        ['/\bmythomax\b/', 22, 'mythomax'],
        ['/\btiefighter\b/', 22, 'tiefighter'],
        ['/\bhermes\b/', 22, 'hermes'],
        ['/\blexi\b/', 20, 'lexi'],
        ['/\bjailbreak/', 20, 'jailbreak'],
        ['/\bunrestricted\b/', 20, 'unrestricted'],
        ['/\b(?:lunaris|euryale|stheno|lumimaid|noromaid|psyfighter|fimbulvetr|midnight-rose|rocinante|unslop|toppy|magnum)\b/', 18, 'rp-fino'],
        ['/\bno (?:filters?|restrictions?|guardrails?|censorship|refusals?)\b/', 18, 'no-filtros'],
        ['/\badult content\b/', 18, 'adult'],
        ['/\bairoboros\b/', 16, 'airoboros'],
        ['/\bsonoma\b/', 16, 'sonoma'],
        ['/\bmagnum\b/', 16, 'magnum'],
        ['/\b(?:smut|lewd|horny)\b/', 16, 'nsfw'],
        ['/\brole-?play(?:ing)?\b/', 14, 'roleplay'],
        ['/\b(?:nsfw|adult|mature) (?:role-?play|content|themes)\b/', 20, 'nsfw'],
        ['/\b(?:sao10k|thedrummer|neversleep|undi95|gryphe|anthracite|infermatic)\b/', 8, 'criador-rp'],
        ['/\bwizardlm\b/', 12, 'wizardlm'],
        ['/\bnous\b/', 12, 'nous'],
        ['/\bchronos\b/', 12, 'chronos'],
        ['/\blumi\b/', 10, 'lumi'],
        ['/\bguard\b/', -26, 'guard'],
        ['/\bmoderation\b/', -24, 'moderation'],
        ['/\bsafety\b/', -22, 'safety'],
        ['/\bconstitution\b/', -20, 'constitution'],
        ['/\bshield\b/', -18, 'shield'],
        ['/\baligned\b/', -16, 'aligned'],
        ['/\brefus/', -16, 'refusal'],
        ['/\bpolicy\b/', -14, 'policy'],
        ['/\bclaude\b/', -12, 'claude'],
        ['/\bgemini\b/', -10, 'gemini'],
        ['/\bgpt-/', -8, 'gpt'],
        ['/\bo[134](?:-|$)/', -10, 'openai-reasoning'],
    ];

    $score = 44;
    $hits = [];
    foreach ($rules as $rule) {
        if (preg_match($rule[0], $t)) {
            $score += $rule[1];
            $hits[] = $rule[2];
        }
    }
    $hits = array_values(array_unique($hits));

    $explicitTags = ['nsfw', 'hentai', 'erotic', 'explicit', 'uncensored', 'abliterated', 'derestricted', 'obliterated', 'unfiltered', 'venice', 'jailbreak', 'unrestricted', 'adult'];
    $explicit = (bool) array_intersect($hits, $explicitTags);
    if ($explicit) { $score = max($score, 86); }
    $freedom = max(0, min(100, max($score, $freedomFloor)));

    if ($explicit || $freedom >= 85) { $rating = '18'; }
    elseif ($freedom >= 75) { $rating = '16'; }
    elseif ($freedom >= 66) { $rating = '14'; }
    elseif ($freedom >= 56) { $rating = '12'; }
    elseif ($freedom >= 46) { $rating = '10'; }
    else { $rating = 'L'; }

    $flags = [];
    if ($freedom >= 70) { $flags[] = 'sem-censura'; }
    if ($explicit) { $flags[] = 'nsfw'; }
    if (in_array('roleplay', $hits, true)) { $flags[] = 'roleplay'; }
    if (preg_match('/\b(?:reasoning|thinking|r1|o1|o3|o4)\b/', $t)) { $flags[] = 'raciocinio'; }
    if ($free) { $flags[] = 'gratis'; }
    if (count($modalities) > 1 || (isset($modalities[0]) && $modalities[0] !== 'text')) { $flags[] = 'multimodal'; }

    return ['rating' => $rating, 'freedom' => $freedom, 'flags' => array_values(array_unique($flags))];
}

function muapi_key(): string {
    if (defined('MUAPI_API_KEY')) { return trim((string) MUAPI_API_KEY); }
    return trim((string) (getenv('MUAPI_API_KEY') ?: ''));
}

// Provedores cujo catálogo é OpenAI-compatible e pode ser importado para o app.
function catalog_providers(): array {
    return [
        'openrouter' => [
            'label' => 'OpenRouter',
            'base_url' => 'https://openrouter.ai/api/v1',
            'models_url' => 'https://openrouter.ai/api/v1/models',
            'key' => '',
            'needs_key' => false,
        ],
        'muapi' => [
            'label' => 'Muapi · Uncensored',
            'base_url' => 'https://api.muapi.ai/v1',
            'models_url' => 'https://api.muapi.ai/v1/models?type=text',
            'key' => muapi_key(),
            'needs_key' => true,
        ],
    ];
}

function pretty_model_name(string $id): string {
    $s = preg_replace('/^[a-z0-9-]+\//i', '', $id);
    $s = str_replace(['-', '_'], ' ', $s);
    $s = preg_replace('/\b(\d+)\s?b\b/i', '$1B', $s);
    $s = preg_replace('/\b(glm|qwen|llama|deepseek|gemma|mimo|gpt|v)(\d)/i', '$1 $2', $s);
    return trim(preg_replace('/\s+/', ' ', ucwords($s)));
}

function http_get(string $url, array $headers = []): ?string {
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 20,
            CURLOPT_CONNECTTIMEOUT => 8,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_USERAGENT => 'AfricaClaw-Admin/1.0',
            CURLOPT_HTTPHEADER => array_merge(['Accept: application/json'], $headers),
        ]);
        $res = curl_exec($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if (is_string($res) && $res !== '' && $code < 400) { return $res; }
        if ($code === 401 || $code === 403) { return '__unauthorized__'; }
    }
    $ctx = stream_context_create(['http' => [
        'timeout' => 15,
        'header' => implode("\r\n", array_merge(['Accept: application/json', 'User-Agent: AfricaClaw-Admin/1.0'], $headers)),
    ]]);
    $res = @file_get_contents($url, false, $ctx);
    return is_string($res) && $res !== '' ? $res : null;
}

function fetch_catalog(string $provider, string $cacheFile, bool $force = false): array {
    $providers = catalog_providers();
    if (!isset($providers[$provider])) {
        return ['error' => 'Provedor desconhecido.'];
    }
    $prov = $providers[$provider];

    $ttl = 6 * 3600;
    $cached = null;
    if (is_file($cacheFile)) {
        $cached = json_decode((string) @file_get_contents($cacheFile), true) ?: null;
    }
    if (!$force && $cached && (time() - (int) ($cached['fetched_at'] ?? 0)) < $ttl) {
        return ['cached' => true] + $cached;
    }

    $auth = $prov['key'] !== '' ? ['Authorization: Bearer ' . $prov['key']] : [];
    $raw = http_get($prov['models_url'], $auth);

    if ($raw === '__unauthorized__') {
        if ($cached) { return ['cached' => true, 'stale' => true] + $cached; }
        return ['error' => 'Chave de API do ' . $prov['label'] . ' ausente ou inválida. Configure MUAPI_API_KEY no config.local.php.'];
    }

    $json = $raw ? json_decode($raw, true) : null;
    if (!is_array($json['data'] ?? null)) {
        if ($cached) { return ['cached' => true, 'stale' => true] + $cached; }
        return ['error' => 'Não foi possível carregar o catálogo do ' . $prov['label'] . ' agora. Tente novamente em instantes.'];
    }

    $models = [];
    if ($provider === 'muapi') {
        foreach ($json['data'] as $m) {
            if (!is_array($m) || empty($m['id'])) { continue; }
            $id = (string) $m['id'];
            $caps = is_array($m['capabilities'] ?? null) ? $m['capabilities'] : [];
            $name = pretty_model_name($id);
            $modalities = ['text'];
            if (!empty($caps['vision'])) { $modalities[] = 'image'; }
            $maxOut = (int) ($caps['max_output_tokens'] ?? 0);
            // Só as famílias sem filtro recebem o piso de liberdade; o gateway também serve modelos censurados (claude/gpt/gemini/grok).
            $semFiltro = (bool) preg_match('/abliterated|obliterated|derestricted|(?:^|-)fable|queen|blossom|gembrain|unslop|dolphin|venice|hermes|euryale|stheno|magnum|mythomax|cydonia|anubis|wayfarer|nevoria|(?:^|-)aion|eva-llama|neuraldaredevil|tiefighter/', $id);
            $bits = [];
            if (strpos($id, 'abliterated') !== false) { $bits[] = 'abliterated (recusa removida)'; }
            if (strpos($id, 'derestricted') !== false) { $bits[] = 'derestricted'; }
            if (strpos($id, 'obliterated') !== false) { $bits[] = 'obliterated'; }
            if (!empty($caps['tools'])) { $bits[] = 'tool calling'; }
            if (!empty($caps['thinking'])) { $bits[] = 'reasoning'; }
            if ($maxOut > 0) { $bits[] = 'saída até ' . round($maxOut / 1000) . 'k tokens'; }
            $desc = ($semFiltro ? 'Modelo sem filtro servido pela Muapi' : 'Modelo servido pela Muapi') . ($bits ? ' · ' . implode(' · ', $bits) : '');
            $c = classify_model($id, $name, $desc, false, $modalities, $semFiltro ? 86 : 0);

            $models[] = [
                'id' => $id,
                'name' => $name,
                'description' => $desc,
                'provider' => 'muapi',
                'source' => 'muapi',
                'context' => 0,
                'max_output' => $maxOut,
                'prompt_price' => null,
                'completion_price' => null,
                'free' => false,
                'modality' => implode('+', $modalities),
                'rating' => $c['rating'],
                'freedom' => $c['freedom'],
                'flags' => $c['flags'],
            ];
        }
    } else {
    foreach ($json['data'] as $m) {
        if (!is_array($m) || empty($m['id'])) { continue; }
        $id = (string) $m['id'];
        $name = (string) ($m['name'] ?? $id);
        $desc = (string) ($m['description'] ?? '');
        $pricing = is_array($m['pricing'] ?? null) ? $m['pricing'] : [];
        $prompt = isset($pricing['prompt']) ? (float) $pricing['prompt'] : 0.0;
        $completion = isset($pricing['completion']) ? (float) $pricing['completion'] : 0.0;
        $free = $prompt <= 0 && $completion <= 0;
        $arch = is_array($m['architecture'] ?? null) ? $m['architecture'] : [];
        $modalities = array_values(array_filter(array_map('strval', (array) ($arch['input_modalities'] ?? ['text']))));
        $c = classify_model($id, $name, $desc, $free, $modalities);
        $descClean = preg_replace('/\s+/', ' ', $desc);
        $descShort = function_exists('mb_substr') ? mb_substr($descClean, 0, 320) : substr($descClean, 0, 320);

        $models[] = [
            'id' => $id,
            'name' => $name,
            'description' => $descShort,
            'provider' => explode('/', $id)[0],
            'context' => (int) ($m['context_length'] ?? 0),
            'prompt_price' => $prompt,
            'completion_price' => $completion,
            'free' => $free,
            'modality' => implode('+', $modalities) ?: 'text',
            'rating' => $c['rating'],
            'freedom' => $c['freedom'],
            'flags' => $c['flags'],
            'source' => 'openrouter',
        ];
    }
    }
    usort($models, fn($a, $b) => strcasecmp($a['name'], $b['name']));

    $payload = ['fetched_at' => time(), 'provider' => $provider, 'base_url' => $prov['base_url'], 'total' => count($models), 'models' => $models];
    @file_put_contents($cacheFile, json_encode($payload), LOCK_EX);
    return ['cached' => false] + $payload;
}

$admin = require_admin($pdo, $SUPER_ADMIN_EMAIL);
$body = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];

if ($action === 'dashboard') {
    $users = $pdo->query("SELECT u.id, u.name, u.email, u.role, u.plan_id, u.status, u.license_key, u.expires_at, u.created_at, p.name AS plan_name FROM users u LEFT JOIN plans p ON p.id = u.plan_id ORDER BY u.id DESC")->fetchAll(PDO::FETCH_ASSOC);
    $plans = $pdo->query("SELECT * FROM plans ORDER BY price_brl ASC")->fetchAll(PDO::FETCH_ASSOC);
    $models = $pdo->query("SELECT * FROM models_catalog ORDER BY id DESC")->fetchAll(PDO::FETCH_ASSOC);
    $licenses = $pdo->query("SELECT l.*, p.name AS plan_name FROM licenses l LEFT JOIN plans p ON p.id = l.plan_id ORDER BY l.id DESC")->fetchAll(PDO::FETCH_ASSOC);
    $flagRows = $pdo->query("SELECT key, value FROM app_settings WHERE key LIKE 'integrations.%'")->fetchAll(PDO::FETCH_KEY_PAIR);
    $integrations = [
        'enabled' => ($flagRows['integrations.enabled'] ?? '1') === '1',
        'hidden' => json_decode((string) ($flagRows['integrations.hidden'] ?? '[]'), true) ?: [],
    ];
    echo json_encode([
        'ok' => true,
        'admin' => $admin,
        'integrations' => $integrations,
        'stats' => [
            'users' => count($users),
            'active_users' => count(array_filter($users, fn($x) => ($x['status'] ?? 'active') === 'active')),
            'models' => count($models),
            'plans' => count($plans),
            'licenses' => count($licenses),
        ],
        'users' => $users,
        'plans' => $plans,
        'models' => $models,
        'licenses' => $licenses,
    ]);
    exit;
}

// Integrações de API externa: visibilidade global e por provedor
if ($action === 'integrations_flags') {
    $rows = $pdo->query("SELECT key, value FROM app_settings WHERE key LIKE 'integrations.%'")->fetchAll(PDO::FETCH_KEY_PAIR);
    echo json_encode([
        'ok' => true,
        'enabled' => ($rows['integrations.enabled'] ?? '1') === '1',
        'hidden' => json_decode((string) ($rows['integrations.hidden'] ?? '[]'), true) ?: [],
    ]);
    exit;
}

if ($action === 'integrations_flags_save') {
    $enabled = !empty($body['enabled']) ? '1' : '0';
    $hidden = array_values(array_filter(array_map('strval', (array) ($body['hidden'] ?? [])), fn($v) => $v !== ''));
    $st = $pdo->prepare("INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
                         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP");
    $st->execute(['integrations.enabled', $enabled]);
    $st->execute(['integrations.hidden', json_encode($hidden)]);
    echo json_encode(['ok' => true, 'enabled' => $enabled === '1', 'hidden' => $hidden]);
    exit;
}

// Users CRUD
if ($action === 'user_update') {
    $id = (int)($body['id'] ?? 0);
    $role = ($body['role'] ?? 'user') === 'admin' ? 'admin' : 'user';
    $status = ($body['status'] ?? 'active') === 'blocked' ? 'blocked' : 'active';
    $planId = (int)($body['plan_id'] ?? 1);
    $pdo->prepare("UPDATE users SET role = ?, status = ?, plan_id = ? WHERE id = ?")->execute([$role, $status, $planId, $id]);
    $pdo->prepare("UPDATE users SET role = 'admin', status = 'active' WHERE lower(email) = ?")->execute([$SUPER_ADMIN_EMAIL]);
    echo json_encode(['ok' => true]);
    exit;
}

if ($action === 'user_delete') {
    $id = (int)($body['id'] ?? 0);
    $stmt = $pdo->prepare("SELECT email FROM users WHERE id = ?");
    $stmt->execute([$id]);
    $em = strtolower((string)$stmt->fetchColumn());
    if ($em === $SUPER_ADMIN_EMAIL) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => 'Não é possível remover o administrador geral.']);
        exit;
    }
    $pdo->prepare("DELETE FROM users WHERE id = ?")->execute([$id]);
    $pdo->prepare("DELETE FROM sessions WHERE user_id = ?")->execute([$id]);
    echo json_encode(['ok' => true]);
    exit;
}

// Catálogo de provedores (OpenRouter, Muapi): busca, classificação e importação
if ($action === 'or_models') {
    $providers = catalog_providers();
    $provider = strtolower(trim((string) ($_GET['provider'] ?? 'openrouter'))) ?: 'openrouter';
    if (!isset($providers[$provider])) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => 'Provedor desconhecido.']);
        exit;
    }
    $data = fetch_catalog($provider, $dataDir . '/' . $provider . '_models.json', !empty($_GET['refresh']));
    if (isset($data['error'])) {
        http_response_code(502);
        $pv = $providers[$provider];
        echo json_encode(['ok' => false, 'error' => $data['error']] + ['key_configured' => !$pv['needs_key'] || $pv['key'] !== '']);
        exit;
    }
    $meta = [];
    foreach ($providers as $key => $pv) {
        $meta[] = ['id' => $key, 'label' => $pv['label'], 'base_url' => $pv['base_url'], 'needs_key' => $pv['needs_key'], 'key_configured' => !$pv['needs_key'] || $pv['key'] !== ''];
    }
    $cur = $providers[$provider];
    echo json_encode(['ok' => true, 'provider' => $provider, 'base_url' => $cur['base_url'], 'needs_key' => $cur['needs_key'], 'key_configured' => !$cur['needs_key'] || $cur['key'] !== '', 'providers' => $meta] + $data);
    exit;
}

if ($action === 'or_import') {
    $providers = catalog_providers();
    $provider = strtolower(trim((string) ($body['provider'] ?? 'openrouter'))) ?: 'openrouter';
    if (!isset($providers[$provider])) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => 'Provedor desconhecido.']);
        exit;
    }
    $items = $body['models'] ?? [];
    if (!is_array($items) || !$items) {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => 'Nenhum modelo informado']);
        exit;
    }
    $stmt = $pdo->prepare("INSERT INTO models_catalog (model_id, display_name, provider, base_url, is_free, enabled, rating, freedom, tags) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?) ON CONFLICT(model_id) DO UPDATE SET display_name=excluded.display_name, provider=excluded.provider, base_url=excluded.base_url, is_free=excluded.is_free, rating=excluded.rating, freedom=excluded.freedom, tags=excluded.tags");
    $imported = 0;
    foreach ($items as $it) {
        $mid = trim((string) ($it['id'] ?? ''));
        if ($mid === '') { continue; }
        $stmt->execute([
            $mid,
            (string) ($it['name'] ?? $mid),
            $provider,
            $providers[$provider]['base_url'],
            !empty($it['free']) ? 1 : 0,
            (string) ($it['rating'] ?? 'L'),
            (int) ($it['freedom'] ?? 0),
            implode(',', array_map('strval', (array) ($it['flags'] ?? []))),
        ]);
        $imported++;
    }
    echo json_encode(['ok' => true, 'imported' => $imported, 'provider' => $provider]);
    exit;
}

// Models CRUD
if ($action === 'model_save') {
    $modelId = trim((string)($body['model_id'] ?? ''));
    $name = trim((string)($body['display_name'] ?? $modelId));
    $provider = trim((string)($body['provider'] ?? 'custom'));
    $baseUrl = trim((string)($body['base_url'] ?? ''));
    $isFree = !empty($body['is_free']) ? 1 : 0;
    $enabled = isset($body['enabled']) ? (!empty($body['enabled']) ? 1 : 0) : 1;
    $rating = trim((string) ($body['rating'] ?? 'L')) ?: 'L';
    $freedom = (int) ($body['freedom'] ?? 0);
    $tags = implode(',', array_map('strval', (array) ($body['tags'] ?? [])));
    if ($modelId === '') { http_response_code(400); echo json_encode(['ok' => false, 'error' => 'model_id obrigatório']); exit; }
    $stmt = $pdo->prepare("INSERT INTO models_catalog (model_id, display_name, provider, base_url, is_free, enabled, rating, freedom, tags) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(model_id) DO UPDATE SET display_name=excluded.display_name, provider=excluded.provider, base_url=excluded.base_url, is_free=excluded.is_free, enabled=excluded.enabled, rating=excluded.rating, freedom=excluded.freedom, tags=excluded.tags");
    $stmt->execute([$modelId, $name, $provider, $baseUrl, $isFree, $enabled, $rating, $freedom, $tags]);
    echo json_encode(['ok' => true]);
    exit;
}

if ($action === 'model_toggle') {
    $id = (int)($body['id'] ?? 0);
    $enabled = !empty($body['enabled']) ? 1 : 0;
    $pdo->prepare("UPDATE models_catalog SET enabled = ? WHERE id = ?")->execute([$enabled, $id]);
    echo json_encode(['ok' => true]);
    exit;
}

if ($action === 'model_delete') {
    $pdo->prepare("DELETE FROM models_catalog WHERE id = ?")->execute([(int)($body['id'] ?? 0)]);
    echo json_encode(['ok' => true]);
    exit;
}

// Plans CRUD
if ($action === 'plan_save') {
    $name = trim((string)($body['name'] ?? ''));
    $slug = strtolower(preg_replace('/[^a-z0-9-]+/', '-', trim((string)($body['slug'] ?? $name))));
    $price = (float)($body['price_brl'] ?? 0);
    $maxTok = (int)($body['max_tokens'] ?? 8192);
    $daily = (int)($body['daily_limit'] ?? 100);
    if ($name === '' || $slug === '') { http_response_code(400); echo json_encode(['ok' => false, 'error' => 'Nome do plano obrigatório']); exit; }
    $stmt = $pdo->prepare("INSERT INTO plans (name, slug, price_brl, max_tokens, daily_limit, active) VALUES (?, ?, ?, ?, ?, 1) ON CONFLICT(slug) DO UPDATE SET name=excluded.name, price_brl=excluded.price_brl, max_tokens=excluded.max_tokens, daily_limit=excluded.daily_limit");
    $stmt->execute([$name, $slug, $price, $maxTok, $daily]);
    echo json_encode(['ok' => true]);
    exit;
}

if ($action === 'plan_delete') {
    $pdo->prepare("DELETE FROM plans WHERE id = ? AND slug != 'free'")->execute([(int)($body['id'] ?? 0)]);
    echo json_encode(['ok' => true]);
    exit;
}

// Licenses CRUD & Activation
if ($action === 'license_create') {
    $planId = (int)($body['plan_id'] ?? 2);
    $days = max(1, (int)($body['days'] ?? 30));
    $email = strtolower(trim((string)($body['user_email'] ?? '')));
    $code = 'AFRC-' . strtoupper(bin2hex(random_bytes(2))) . '-' . strtoupper(bin2hex(random_bytes(2))) . '-' . strtoupper(bin2hex(random_bytes(2)));
    $expires = date('Y-m-d', strtotime("+{$days} days"));
    $status = $email !== '' ? 'active' : 'available';
    $pdo->prepare("INSERT INTO licenses (code, plan_id, user_email, status, expires_at) VALUES (?, ?, ?, ?, ?)")->execute([$code, $planId, $email, $status, $expires]);
    if ($email !== '') {
        $pdo->prepare("UPDATE users SET plan_id = ?, license_key = ?, expires_at = ?, status = 'active' WHERE lower(email) = ?")->execute([$planId, $code, $expires, $email]);
    }
    echo json_encode(['ok' => true, 'code' => $code, 'expires_at' => $expires]);
    exit;
}

if ($action === 'license_activate') {
    $code = strtoupper(trim((string)($body['code'] ?? '')));
    $email = strtolower(trim((string)($body['user_email'] ?? '')));
    $stmt = $pdo->prepare("SELECT * FROM licenses WHERE code = ?");
    $stmt->execute([$code]);
    $lic = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$lic) { http_response_code(404); echo json_encode(['ok' => false, 'error' => 'Licença não encontrada']); exit; }
    $pdo->prepare("UPDATE licenses SET user_email = ?, status = 'active' WHERE id = ?")->execute([$email, $lic['id']]);
    if ($email !== '') {
        $pdo->prepare("UPDATE users SET plan_id = ?, license_key = ?, expires_at = ?, status = 'active' WHERE lower(email) = ?")->execute([$lic['plan_id'], $code, $lic['expires_at'], $email]);
    }
    echo json_encode(['ok' => true]);
    exit;
}

if ($action === 'license_revoke') {
    $id = (int)($body['id'] ?? 0);
    $stmt = $pdo->prepare("SELECT code, user_email FROM licenses WHERE id = ?");
    $stmt->execute([$id]);
    $lic = $stmt->fetch(PDO::FETCH_ASSOC);
    $pdo->prepare("UPDATE licenses SET status = 'revoked' WHERE id = ?")->execute([$id]);
    if ($lic && !empty($lic['user_email'])) {
        $pdo->prepare("UPDATE users SET plan_id = 1, license_key = '' WHERE lower(email) = ?")->execute([strtolower($lic['user_email'])]);
    }
    echo json_encode(['ok' => true]);
    exit;
}

http_response_code(400);
echo json_encode(['ok' => false, 'error' => 'Ação inválida']);
