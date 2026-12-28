import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const distDir = path.join(__dirname, 'dist');
const swPath = path.join(distDir, 'sw.js');

function getFiles(dir, fileList = []) {
  if (!fs.existsSync(dir)) return fileList;
  const files = fs.readdirSync(dir);
  for (const file of files) {
    const filePath = path.join(dir, file);
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      getFiles(filePath, fileList);
    } else {
      const relPath = path.relative(distDir, filePath).replace(/\\/g, '/');
      if (
        relPath !== 'sw.js' &&
        !relPath.endsWith('.map') &&
        !relPath.startsWith('.') &&
        !relPath.includes('node_modules')
      ) {
        fileList.push('/' + relPath);
      }
    }
  }
  return fileList;
}

try {
  if (fs.existsSync(swPath)) {
    console.log('Generating dynamic Service Worker asset cache list...');
    const files = getFiles(distDir);
    
    const urlsToCache = [
      '/',
      '/index.html',
      '/manifest.json',
      '/icon.svg',
      '/apple-touch-icon.png',
      '/pwa-192x192.png',
      '/pwa-512x512.png',
      '/pwa-maskable-512x512.png',
      'https://cdn.tailwindcss.com',
      'https://fonts.googleapis.com/css2?family=Cairo:wght@600;700;800;900&family=Tajawal:wght@400;500;700;800&display=swap',
      ...files
    ];
    
    const uniqueUrls = [...new Set(urlsToCache)].filter(Boolean);
    
    let swContent = fs.readFileSync(swPath, 'utf8');
    
    const arrayRegex = /const\s+urlsToCache\s*=\s*\[[\s\S]*?\];/;
    const replacement = `const urlsToCache = ${JSON.stringify(uniqueUrls, null, 2)};`;
    
    if (arrayRegex.test(swContent)) {
      swContent = swContent.replace(arrayRegex, replacement);
      fs.writeFileSync(swPath, swContent, 'utf8');
      console.log(`Successfully injected ${uniqueUrls.length} URLs to precache in ${swPath}`);
    } else {
      console.warn('Placeholder const urlsToCache not found in sw.js');
    }
  } else {
    console.error(`Service Worker file not found at ${swPath}`);
  }
} catch (error) {
  console.error('Error in generate-sw.js:', error);
}
