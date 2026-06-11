const http = require("http");
const fs = require("fs").promises;
const path = require("path");
const https = require("https");

const PORT = process.env.PORT || 3000;

const KEYWORDS = {
  nodejs: [
    "https://nodejs.org/en/about",
    "https://en.wikipedia.org/wiki/Node.js",
    "https://nodejs.org/en/learn/getting-started/introduction-to-nodejs",
  ],
  javascript: [
    "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Introduction",
    "https://en.wikipedia.org/wiki/JavaScript",
  ],
  python: [
    "https://www.python.org/about/",
    "https://en.wikipedia.org/wiki/Python_(programming_language)",
  ],
  linux: [
    "https://en.wikipedia.org/wiki/Linux",
    "https://www.linux.org/pages/download/",
  ],
  http: [
    "https://en.wikipedia.org/wiki/HTTP",
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Overview",
  ],
};

const server = http.createServer(async (req, res) => {
  // CORS заголовки
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url, `http://localhost`);
  
  // Отдача HTML страницы
  if (req.method === "GET" && url.pathname === "/") {
    try {
      const html = await fs.readFile(path.join(__dirname, "public/index.html"));
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(html);
    } catch (err) {
      res.writeHead(404);
      res.end("HTML файл не найден");
    }
    return;
  }
  
  // API: список ключевых слов
  if (req.method === "GET" && url.pathname === "/api/keywords") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(Object.keys(KEYWORDS)));
    return;
  }
  
  // API: получить URL по ключевому слову
  if (req.method === "POST" && url.pathname === "/api/urls") {
    let body = "";
    req.on("data", chunk => body += chunk);
    req.on("end", () => {
      try {
        const { keyword } = JSON.parse(body);
        const kw = keyword.toLowerCase().trim();
        const urls = KEYWORDS[kw];
        
        if (!urls) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: `Нет URL для ключевого слова "${keyword}"` }));
        } else {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ keyword: kw, urls }));
        }
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Неверный формат запроса" }));
      }
    });
    return;
  }
  
  // API: загрузка страницы (Server-Sent Events)
  if (req.method === "GET" && url.pathname === "/api/fetch") {
    const targetUrl = url.searchParams.get("url");
    
    if (!targetUrl) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Отсутствует параметр url" }));
      return;
    }
    
    // Валидация URL
    try {
      new URL(targetUrl);
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Некорректный URL" }));
      return;
    }
    
    // Настройка SSE
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Access-Control-Allow-Origin": "*",
    });
    
    const lib = targetUrl.startsWith("https") ? https : http;
    let request = null;
    
    try {
      request = lib.get(targetUrl, {
        headers: { "User-Agent": "Mozilla/5.0 WebCrawler/1.0" }
      }, (response) => {
        // Обработка редиректов
        if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
          response.destroy();
          // Перенаправляем запрос на новый URL
          const newUrl = response.headers.location;
          const newLib = newUrl.startsWith("https") ? https : http;
          
          const newRequest = newLib.get(newUrl, {
            headers: { "User-Agent": "Mozilla/5.0 WebCrawler/1.0" }
          }, (newResponse) => {
            handleResponse(newResponse, res);
          });
          
          newRequest.on("error", (err) => {
            res.write(`data: ${JSON.stringify({ type: "error", message: err.message })}\n\n`);
            res.end();
          });
          
          return;
        }
        
        handleResponse(response, res);
      });
      
      request.setTimeout(15000, () => {
        request.destroy();
        res.write(`data: ${JSON.stringify({ type: "error", message: "Превышено время ожидания" })}\n\n`);
        res.end();
      });
      
      request.on("error", (err) => {
        res.write(`data: ${JSON.stringify({ type: "error", message: err.message })}\n\n`);
        res.end();
      });
      
    } catch (err) {
      res.write(`data: ${JSON.stringify({ type: "error", message: err.message })}\n\n`);
      res.end();
    }
    
    function handleResponse(response, res) {
      const total = parseInt(response.headers["content-length"] || "0", 10);
      let received = 0;
      const chunks = [];
      
      response.on("data", (chunk) => {
        received += chunk.length;
        chunks.push(chunk);
        
        const progress = total ? Math.round((received / total) * 100) : null;
        res.write(`data: ${JSON.stringify({ 
          type: "progress", 
          received, 
          total, 
          progress 
        })}\n\n`);
      });
      
      response.on("end", () => {
        const content = Buffer.concat(chunks).toString("utf8");
        res.write(`data: ${JSON.stringify({ 
          type: "done", 
          content, 
          received 
        })}\n\n`);
        res.end();
      });
      
      response.on("error", (err) => {
        res.write(`data: ${JSON.stringify({ type: "error", message: err.message })}\n\n`);
        res.end();
      });
    }
    
    return;
  }
  
  // 404
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Не найдено" }));
});

server.listen(PORT, () => {
  console.log(`Сервер запущен на http://localhost:${PORT}`);
});