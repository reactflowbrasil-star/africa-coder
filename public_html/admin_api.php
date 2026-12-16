<?php
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Auth-Token');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

$SUPER_ADMIN_EMAIL = 'agenciaafricaweb@gmail.com';
$dataDir = __DIR__ . '/.data';
if (!is_dir($dataDir)) @mkdir($dataDir, 0755, true);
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

// Models CRUD
if ($action === 'model_save') {
    $modelId = trim((string)($body['model_id'] ?? ''));
    $name = trim((string)($body['display_name'] ?? $modelId));
    $provider = trim((string)($body['provider'] ?? 'custom'));
    $baseUrl = trim((string)($body['base_url'] ?? ''));
    $isFree = !empty($body['is_free']) ? 1 : 0;
    $enabled = isset($body['enabled']) ? (!empty($body['enabled']) ? 1 : 0) : 1;
    if ($modelId === '') { http_response_code(400); echo json_encode(['ok' => false, 'error' => 'model_id obrigatório']); exit; }
    $stmt = $pdo->prepare("INSERT INTO models_catalog (model_id, display_name, provider, base_url, is_free, enabled) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(model_id) DO UPDATE SET display_name=excluded.display_name, provider=excluded.provider, base_url=excluded.base_url, is_free=excluded.is_free, enabled=excluded.enabled");
    $stmt->execute([$modelId, $name, $provider, $baseUrl, $isFree, $enabled]);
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
