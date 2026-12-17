<?php
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Upstream-Url, X-Api-Key');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

$DEFAULT_UPSTREAM = 'https://generativelanguage.googleapis.com/v1beta/openai';
foreach ([__DIR__ . '/config.local.php', dirname(__DIR__) . '/config.local.php'] as $__cfg) {
    if (is_file($__cfg)) { require_once $__cfg; break; }
}
$DEFAULT_API_KEY = defined('DEFAULT_API_KEY') ? DEFAULT_API_KEY : (getenv('GEMINI_API_KEY') ?: '');
$OPENHANDS_UPSTREAM = 'https://llm-proxy.app.all-hands.dev/v1';
$OPENHANDS_API_KEY = defined('OPENHANDS_API_KEY') ? OPENHANDS_API_KEY : (getenv('OPENHANDS_API_KEY') ?: '');
$MUAPI_API_KEY = defined('MUAPI_API_KEY') ? MUAPI_API_KEY : (getenv('MUAPI_API_KEY') ?: '');
$path = $_GET['p'] ?? '/v1/models';
if ($path[0] !== '/') { $path = '/' . $path; }

if ($path === '/health') {
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['status' => 'ok', 'provider' => 'gemini', 'muapi' => $MUAPI_API_KEY !== '']);
    exit;
}

$customBase = trim($_SERVER['HTTP_X_UPSTREAM_URL'] ?? '');
$apiKey = trim($_SERVER['HTTP_X_API_KEY'] ?? '');

$method = $_SERVER['REQUEST_METHOD'];
$raw = file_get_contents('php://input');

// Auto-inject server-side OpenHands key when OpenHands provider is selected without a custom key
if ($customBase !== '' && stripos($customBase, 'all-hands.dev') !== false && $apiKey === '' && $OPENHANDS_API_KEY !== '') {
    $apiKey = $OPENHANDS_API_KEY;
}

// Muapi: usa a chave da casa quando o cliente não envia a própria
if ($customBase !== '' && stripos($customBase, 'muapi.ai') !== false && $apiKey === '' && $MUAPI_API_KEY !== '') {
    $apiKey = $MUAPI_API_KEY;
}

// Automatic fallback: if user picked OpenRouter/Groq/OpenAI without an API key on chat POST,
// automatically route to the default Gemini backend so it never fails with Missing Authentication header.
$needsKey = ($customBase !== '' && preg_match('#(openrouter\.ai|groq\.com|openai\.com|notrack\.ai)#i', $customBase));
// Auto-route multimodal (image/PDF) requests to Gemini 2.5 Flash if current model is text-only
$hasMultimodal = ($method === 'POST' && strpos($raw, '"type":"image_url"') !== false);
$decodedReq = ($method === 'POST') ? json_decode($raw, true) : null;
$reqModel = is_array($decodedReq) ? strtolower((string)($decodedReq['model'] ?? '')) : '';
$isVisionModel = (bool)preg_match('#(gemini|gpt-4o|gpt-5|claude-3|claude-4|claude-sonnet|vision|vl|pixtral|llava)#i', $reqModel);

if (($hasMultimodal && !$isVisionModel) || (stripos($customBase, 'openrouter.ai') !== false && $reqModel === 'gemini-2.5-flash')) {
    $base = $DEFAULT_UPSTREAM;
    $apiKey = $DEFAULT_API_KEY;
    if (is_array($decodedReq)) {
        $decodedReq['model'] = 'gemini-2.5-flash';
        $raw = json_encode($decodedReq);
    }
} else if ($method === 'POST' && $needsKey && $apiKey === '') {
    $base = $DEFAULT_UPSTREAM;
    $apiKey = $DEFAULT_API_KEY;
    $decoded = json_decode($raw, true);
    if (is_array($decoded)) {
        $decoded['model'] = 'gemini-2.5-flash';
        $raw = json_encode($decoded);
    }
} else {
    $base = $customBase !== '' ? rtrim($customBase, '/') : $DEFAULT_UPSTREAM;
    if ($apiKey === '' && $base === $DEFAULT_UPSTREAM) {
        $apiKey = $DEFAULT_API_KEY;
    }
}

if (preg_match('#/(v1|openai)$#i', $base) && strpos($path, '/v1/') === 0) {
    $url = $base . substr($path, 3);
} else {
    $url = $base . $path;
}

// Persona global do sistema: injeta como system message quando o cliente não envia uma.
if ($method === 'POST' && strpos($path, 'chat/completions') !== false) {
    $req = json_decode($raw, true);
    if (is_array($req) && is_array($req['messages'] ?? null)) {
        $hasSystem = false;
        foreach ($req['messages'] as $m) {
            if (($m['role'] ?? '') === 'system') { $hasSystem = true; break; }
        }
        if (!$hasSystem) {
            $personaFile = __DIR__ . '/../persona.txt';
            if (is_file($personaFile)) {
                $persona = trim((string) file_get_contents($personaFile));
                if ($persona !== '') {
                    array_unshift($req['messages'], ['role' => 'system', 'content' => $persona]);
                    $raw = json_encode($req);
                }
            }
        }
    }
}

$isStream = ($method === 'POST' && strpos($raw, '"stream":true') !== false);

$headers = [
    'Content-Type: application/json',
    'HTTP-Referer: https://agenciaafrica.com.br',
    'X-Title: Africa/Claw',
    'User-Agent: AfricaClaw/1.0',
];
if ($apiKey !== '') {
    $headers[] = 'Authorization: Bearer ' . $apiKey;
}

$ch = curl_init($url);
$opts = [
    CURLOPT_CUSTOMREQUEST => $method,
    CURLOPT_HTTPHEADER => $headers,
    CURLOPT_TIMEOUT => 180,
    CURLOPT_SSL_VERIFYPEER => false,
    CURLOPT_SSL_VERIFYHOST => 0,
];
if ($method === 'POST') {
    $opts[CURLOPT_POSTFIELDS] = $raw;
}

if ($isStream) {
    header('Content-Type: text/event-stream; charset=utf-8');
    header('Cache-Control: no-cache');
    header('X-Accel-Buffering: no');
    $opts[CURLOPT_RETURNTRANSFER] = false;
    $opts[CURLOPT_WRITEFUNCTION] = function($ch, $chunk) {
        echo $chunk;
        if (ob_get_level() > 0) { @ob_flush(); }
        flush();
        return strlen($chunk);
    };
    curl_setopt_array($ch, $opts);
    curl_exec($ch);
    curl_close($ch);
    exit;
}

$opts[CURLOPT_RETURNTRANSFER] = true;
curl_setopt_array($ch, $opts);
$out = curl_exec($ch);
$code = curl_getinfo($ch, CURLINFO_HTTP_CODE) ?: 502;
$ctype = curl_getinfo($ch, CURLINFO_CONTENT_TYPE) ?: 'application/json; charset=utf-8';
$err = curl_error($ch);
curl_close($ch);
http_response_code($code);
header('Content-Type: ' . $ctype);
echo $out !== false ? $out : json_encode(['error' => ['message' => $err ?: 'Upstream unreachable']]);
