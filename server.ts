import express from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { createServer as createViteServer } from 'vite';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

const execFileAsync = promisify(execFile);

const resolvedBinaryCache: Partial<Record<'ffmpeg' | 'ffprobe', string | null>> = {};

async function resolveMediaBinary(tool: 'ffmpeg' | 'ffprobe'): Promise<string | null> {
  if (resolvedBinaryCache[tool] !== undefined) {
    return resolvedBinaryCache[tool] || null;
  }

  // 1. Prefer system binary if installed in PATH
  try {
    await execFileAsync(tool, ['-version'], { timeout: 5000 });
    resolvedBinaryCache[tool] = tool;
    return tool;
  } catch {}

  // 2. Fallback to bundled static Linux/macOS/Windows binary (critical on Hostinger where system ffmpeg is absent)
  const bundledPath = tool === 'ffmpeg' ? ffmpegStatic : ffprobeStatic?.path;
  if (bundledPath && fs.existsSync(bundledPath)) {
    try {
      fs.chmodSync(bundledPath, 0o755);
    } catch {}
    try {
      await execFileAsync(bundledPath, ['-version'], { timeout: 5000 });
      resolvedBinaryCache[tool] = bundledPath;
      return bundledPath;
    } catch (err) {
      console.error(`Bundled ${tool} binary exists at ${bundledPath} but failed to run:`, err);
    }
  }

  resolvedBinaryCache[tool] = null;
  return null;
}
import { sendNewOrderEmail } from './src/services/emailService';
import {
  INITIAL_PRODUCTS,
  DEFAULT_ADVANTAGES_SECTION,
  DEFAULT_CATEGORIES,
  DEFAULT_CONTACT_INFO,
  DEFAULT_SITE_SETTINGS,
  DEFAULT_WORN_BY_YOU,
  DEFAULT_REVIEWS,
  DEFAULT_HOMEPAGE_CONTENT
} from './src/data/initialProducts';
import { validateDiscountAgainstStore } from './src/utils/saleCountdown';

const PORT = Number(process.env.PORT) || 3000;
const app = express();

// Enable large JSON payloads for direct base64 image uploading
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Directories
const DATA_DIR = path.join(process.cwd(), 'data');
const DATA_UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const UPLOADS_DIR = path.join(process.cwd(), 'public', 'uploads');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const MEDIA_STORE_FILE = path.join(DATA_DIR, 'media_store.json');
const ADMIN_FILE = path.join(DATA_DIR, 'admin.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');

// Ensure directories exist
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(DATA_UPLOADS_DIR)) {
  fs.mkdirSync(DATA_UPLOADS_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// ---------------------------------------------------------------------------
// PERSISTENT MEDIA DATABASE STORE
// ---------------------------------------------------------------------------
interface MediaRecord {
  filename: string;
  contentType: string;
  size: number;
  dataBase64?: string;
  createdAt: string;
  originalName: string;
}

function readMediaStore(): Record<string, MediaRecord> {
  try {
    if (fs.existsSync(MEDIA_STORE_FILE)) {
      return JSON.parse(fs.readFileSync(MEDIA_STORE_FILE, 'utf-8'));
    }
  } catch (err) {
    console.error('Failed to read media store file:', err);
  }
  return {};
}

function writeMediaStore(store: Record<string, MediaRecord>): void {
  try {
    fs.writeFileSync(MEDIA_STORE_FILE, JSON.stringify(store, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to write media store file:', err);
  }
}

// Ensure all media records in data/ are synced to public/uploads and dist/uploads
function syncMediaStore(): void {
  const mediaStore = readMediaStore();
  const distUploadsDir = path.join(process.cwd(), 'dist', 'uploads');

  [UPLOADS_DIR, DATA_UPLOADS_DIR, distUploadsDir].forEach((dir) => {
    if (!fs.existsSync(dir)) {
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch {}
    }
  });

  let updatedStore = false;

  // 1. Sync from mediaStore records (with base64) to disk
  for (const [filename, record] of Object.entries(mediaStore)) {
    const dataPath = path.join(DATA_UPLOADS_DIR, filename);
    const publicPath = path.join(UPLOADS_DIR, filename);
    const distPath = path.join(distUploadsDir, filename);

    if (record.dataBase64) {
      try {
        const buffer = Buffer.from(record.dataBase64, 'base64');
        if (!fs.existsSync(dataPath)) {
          fs.writeFileSync(dataPath, buffer);
        }
        if (!fs.existsSync(publicPath)) {
          fs.writeFileSync(publicPath, buffer);
        }
        if (fs.existsSync(path.join(process.cwd(), 'dist')) && !fs.existsSync(distPath)) {
          fs.writeFileSync(distPath, buffer);
        }
      } catch (err) {
        console.error(`Failed to restore media file ${filename} to disk:`, err);
      }
    } else if (fs.existsSync(dataPath)) {
      try {
        const isVideoFile = /\.(mp4|webm|mov|m4v)$/i.test(filename) || record.contentType?.startsWith('video/');
        if (!isVideoFile) {
          const buf = fs.readFileSync(dataPath);
          record.dataBase64 = buf.toString('base64');
          updatedStore = true;
        }
      } catch {}
    }
  }

  // 2. Scan DATA_UPLOADS_DIR and ensure public and dist have it
  try {
    const files = fs.readdirSync(DATA_UPLOADS_DIR);
    for (const file of files) {
      if (file.startsWith('.')) continue;
      const dataPath = path.join(DATA_UPLOADS_DIR, file);
      const publicPath = path.join(UPLOADS_DIR, file);
      const distPath = path.join(distUploadsDir, file);

      if (!fs.existsSync(publicPath)) {
        try {
          fs.copyFileSync(dataPath, publicPath);
        } catch {}
      }
      if (fs.existsSync(path.join(process.cwd(), 'dist')) && !fs.existsSync(distPath)) {
        try {
          fs.copyFileSync(dataPath, distPath);
        } catch {}
      }

      if (!mediaStore[file]) {
        try {
          const stats = fs.statSync(dataPath);
          const ext = path.extname(file).replace('.', '').toLowerCase();
          const isVideoFile = ext === 'mp4' || ext === 'webm' || ext === 'mov' || ext === 'm4v';
          let ct = 'image/jpeg';
          if (ext === 'png') ct = 'image/png';
          else if (ext === 'webp') ct = 'image/webp';
          else if (ext === 'gif') ct = 'image/gif';
          else if (ext === 'svg') ct = 'image/svg+xml';
          else if (ext === 'mp4' || ext === 'm4v') ct = 'video/mp4';
          else if (ext === 'webm') ct = 'video/webm';
          else if (ext === 'mov') ct = 'video/quicktime';

          mediaStore[file] = {
            filename: file,
            contentType: ct,
            size: stats.size,
            ...(isVideoFile ? {} : { dataBase64: fs.readFileSync(dataPath).toString('base64') }),
            createdAt: stats.birthtime.toISOString(),
            originalName: file
          };
          updatedStore = true;
        } catch {}
      }
    }
  } catch {}

  // 3. Scan UPLOADS_DIR (if any file was placed directly in public/uploads)
  try {
    const pubFiles = fs.readdirSync(UPLOADS_DIR);
    for (const file of pubFiles) {
      if (file.startsWith('.')) continue;
      const publicPath = path.join(UPLOADS_DIR, file);
      const dataPath = path.join(DATA_UPLOADS_DIR, file);
      if (!fs.existsSync(dataPath)) {
        try {
          fs.copyFileSync(publicPath, dataPath);
          const stats = fs.statSync(dataPath);
          const ext = path.extname(file).replace('.', '').toLowerCase();
          const isVideoFile = ext === 'mp4' || ext === 'webm' || ext === 'mov' || ext === 'm4v';
          let ct = 'image/jpeg';
          if (ext === 'png') ct = 'image/png';
          else if (ext === 'webp') ct = 'image/webp';
          else if (ext === 'gif') ct = 'image/gif';
          else if (ext === 'svg') ct = 'image/svg+xml';
          else if (ext === 'mp4' || ext === 'm4v') ct = 'video/mp4';
          else if (ext === 'webm') ct = 'video/webm';
          else if (ext === 'mov') ct = 'video/quicktime';

          mediaStore[file] = {
            filename: file,
            contentType: ct,
            size: stats.size,
            ...(isVideoFile ? {} : { dataBase64: fs.readFileSync(dataPath).toString('base64') }),
            createdAt: stats.birthtime.toISOString(),
            originalName: file
          };
          updatedStore = true;
        } catch {}
      }
    }
  } catch {}

  if (updatedStore) {
    writeMediaStore(mediaStore);
  }
}

// Initial hydration on load
syncMediaStore();

// Generate a lightweight JPEG poster thumbnail from a video file
async function generateVideoPosterFile(videoPath: string, posterPath: string): Promise<boolean> {
  const ffmpegBin = await resolveMediaBinary('ffmpeg');
  if (!ffmpegBin) return false;

  try {
    await execFileAsync(
      ffmpegBin,
      [
        '-y',
        '-ss', '0.15',
        '-i', videoPath,
        '-frames:v', '1',
        '-vf', "scale='if(gt(iw,1080),1080,iw)':-2",
        '-q:v', '3',
        posterPath
      ],
      { timeout: 15000, maxBuffer: 2 * 1024 * 1024 }
    );
    if (fs.existsSync(posterPath) && fs.statSync(posterPath).size > 0) {
      return true;
    }
  } catch {}

  try {
    await execFileAsync(
      ffmpegBin,
      [
        '-y',
        '-ss', '0',
        '-i', videoPath,
        '-frames:v', '1',
        '-vf', "scale='if(gt(iw,1080),1080,iw)':-2",
        '-q:v', '3',
        posterPath
      ],
      { timeout: 15000, maxBuffer: 2 * 1024 * 1024 }
    );
    return fs.existsSync(posterPath) && fs.statSync(posterPath).size > 0;
  } catch {
    return false;
  }
}

function getExplicitMediaContentType(filename: string): string | undefined {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.3gp')) return 'video/3gpp';
  if (lower.endsWith('.poster.jpg') || lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return undefined;
}

// Direct permanent media serving with zero authentication required (customers & public)
// Checks public/uploads, dist/uploads, persistent data/uploads, and media_store.json
app.get(['/uploads/:filename', '/api/images/:filename'], async (req, res) => {
  const rawFilename = req.params.filename;
  const filename = path.basename(rawFilename); // Prevent path traversal attacks
  if (!filename || filename.startsWith('.')) {
    return res.status(404).setHeader('Content-Type', 'text/plain').send('Media not found');
  }

  const setMediaCacheHeaders = () => {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Accept-Ranges', 'bytes');
    const explicitType = getExplicitMediaContentType(filename);
    if (explicitType) {
      res.setHeader('Content-Type', explicitType);
    }
  };

  // 1. Check in public/uploads
  const publicPath = path.join(UPLOADS_DIR, filename);
  if (fs.existsSync(publicPath)) {
    setMediaCacheHeaders();
    return res.sendFile(publicPath);
  }

  // 2. Check in dist/uploads (production)
  const distPath = path.join(process.cwd(), 'dist', 'uploads', filename);
  if (fs.existsSync(distPath)) {
    setMediaCacheHeaders();
    return res.sendFile(distPath);
  }

  // 3. Check in persistent data/uploads
  const dataPath = path.join(DATA_UPLOADS_DIR, filename);
  if (fs.existsSync(dataPath)) {
    try {
      if (!fs.existsSync(publicPath)) fs.copyFileSync(dataPath, publicPath);
    } catch {}
    setMediaCacheHeaders();
    return res.sendFile(dataPath);
  }

  // 4. On-demand poster generation for any existing video lacking a .poster.jpg yet
  if (filename.endsWith('.poster.jpg')) {
    const base = filename.slice(0, -'.poster.jpg'.length);
    for (const vidExt of ['mp4', 'mov', 'm4v', 'webm', '3gp']) {
      const vidName = `${base}.${vidExt}`;
      const candidatePath =
        [path.join(UPLOADS_DIR, vidName), path.join(DATA_UPLOADS_DIR, vidName), path.join(process.cwd(), 'dist', 'uploads', vidName)]
          .find((p) => fs.existsSync(p));
      if (candidatePath) {
        const created = await generateVideoPosterFile(candidatePath, dataPath);
        if (created && fs.existsSync(dataPath)) {
          try {
            fs.copyFileSync(dataPath, publicPath);
          } catch {}
          setMediaCacheHeaders();
          return res.sendFile(dataPath);
        }
      }
    }
  }

  // 5. Check in persistent media_store.json
  const mediaStore = readMediaStore();
  const record = mediaStore[filename];
  if (record && record.dataBase64) {
    const buffer = Buffer.from(record.dataBase64, 'base64');
    try {
      fs.writeFileSync(dataPath, buffer);
      fs.writeFileSync(publicPath, buffer);
    } catch {}
    res.setHeader('Content-Type', record.contentType || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Accept-Ranges', 'bytes');
    return res.send(buffer);
  }

  // 6. File does not exist: Return 404 (NEVER fall through to Vite / index.html!)
  return res.status(404).setHeader('Content-Type', 'text/plain').send('Media not found');
});

// Fallback static middleware for /uploads
app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '365d', immutable: true }));
app.use('/uploads', express.static(DATA_UPLOADS_DIR, { maxAge: '365d', immutable: true }));

// Health check endpoints FIRST
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'sofyra' });
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'sofyra' });
});

// ---------------------------------------------------------------------------
// DATA STORE LOGIC (Persistent JSON file)
// ---------------------------------------------------------------------------
interface StoreData {
  homepage: any;
  products: any[];
  categories: any[];
  wornByYou: any[];
  contactInfo: any;
  siteSettings: any;
  orders: any[];
  reviews: any[];
  discounts?: any[];
}

const DEFAULT_DISCOUNTS = [
  {
    id: 'disc-welcome10',
    code: 'WELCOME10',
    percentage: 10,
    enabled: true,
    description: '10% off entire order'
  }
];

const DEFAULT_STORE: StoreData = {
  homepage: {
    hero: {
      titleLine1: 'JEWELLERY',
      titleLine2: 'THAT SPEAKS YOU',
      ctaText: 'SHOP NOW',
      image: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=85&w=2000&auto=format&fit=crop'
    },
    categories: {
      rings: {
        name: 'RINGS',
        image: 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?q=85&w=900&auto=format&fit=crop'
      },
      bracelets: {
        name: 'BRACELETS',
        image: 'https://images.unsplash.com/photo-1611591475879-11c58d047321?q=85&w=900&auto=format&fit=crop'
      },
      necklaces: {
        name: 'NECKLACES',
        image: 'https://images.unsplash.com/photo-1599643477877-530eb83abc8e?q=85&w=900&auto=format&fit=crop'
      },
      earrings: {
        name: 'EARRINGS',
        image: 'https://images.unsplash.com/photo-1630019852942-f89202989a59?q=85&w=900&auto=format&fit=crop'
      }
    },
    editorial: {
      splitLeftTitle: 'Bestsellers',
      splitLeftSubtitle: 'The Curated Edit',
      splitLeftImage: 'https://images.unsplash.com/photo-1603561591411-07134e71a2a9?q=85&w=1200&auto=format&fit=crop',
      splitRightTitle: 'New Collection',
      splitRightSubtitle: 'New Season Launch',
      splitRightImage: 'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?q=85&w=1200&auto=format&fit=crop',
      spotlightDetailImage: 'https://images.unsplash.com/photo-1598560917505-59a3ad559071?q=85&w=900&auto=format&fit=crop',
      spotlightLifestyleImage: 'https://images.unsplash.com/photo-1611591475879-11c58d047321?q=85&w=1400&auto=format&fit=crop',
      spotlightBadge: 'NEW',
      spotlightTitle: 'HYPE CHAIN BRACELET'
    },
    advantagesSection: DEFAULT_ADVANTAGES_SECTION,
    advantages: {
      customDesignImage: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=700&auto=format&fit=crop',
      versatilityImage: 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?q=80&w=700&auto=format&fit=crop',
      qualityMaterialsImage: 'https://images.unsplash.com/photo-1611591475879-11c58d047321?q=80&w=700&auto=format&fit=crop',
      comfortWearingImage: 'https://images.unsplash.com/photo-1515562141207-7a88fb7ce338?q=80&w=700&auto=format&fit=crop'
    },
    aboutSofyra: DEFAULT_HOMEPAGE_CONTENT.aboutSofyra
  },
  products: INITIAL_PRODUCTS,
  categories: DEFAULT_CATEGORIES,
  wornByYou: DEFAULT_WORN_BY_YOU,
  contactInfo: DEFAULT_CONTACT_INFO,
  siteSettings: DEFAULT_SITE_SETTINGS,
  orders: [],
  reviews: DEFAULT_REVIEWS,
  discounts: DEFAULT_DISCOUNTS
};

function checkImageExists(url: string, mediaStore: Record<string, MediaRecord>): boolean {
  if (!url || typeof url !== 'string') return false;
  if (url.startsWith('http://') || url.startsWith('https://')) return true;
  if (url.startsWith('data:image/')) return true;
  if (url.startsWith('/uploads/')) {
    const filename = path.basename(url);
    if (mediaStore[filename]) return true;
    if (fs.existsSync(path.join(DATA_UPLOADS_DIR, filename))) return true;
    if (fs.existsSync(path.join(UPLOADS_DIR, filename))) return true;
    return false;
  }
  return false;
}

function migrateBrokenImages(store: StoreData): boolean {
  // Never remove or overwrite saved image URLs in data/store.json
  return false;
}

// Read store without ever overwriting existing user data
function readStore(): StoreData {
  try {
    syncMediaStore();

    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      
      // Normalize products so each has category and subcategory
      const rawProducts = Array.isArray(parsed.products) && parsed.products.length > 0
        ? parsed.products
        : INITIAL_PRODUCTS;

      const resolveOptimizedMediaUrl = (url: string): string => {
        if (typeof url !== 'string' || !url.startsWith('/uploads/')) return url;
        const match = url.match(/^\/uploads\/([a-zA-Z0-9._-]+)\.(mov|m4v|webm|3gp)(\?.*)?$/i);
        if (!match) return url;
        const mp4Name = `${match[1]}.mp4`;
        if (
          fs.existsSync(path.join(UPLOADS_DIR, mp4Name)) ||
          fs.existsSync(path.join(DATA_UPLOADS_DIR, mp4Name))
        ) {
          return `/uploads/${mp4Name}`;
        }
        return url;
      };

      const products = rawProducts.map((p: any) => {
        let cat = p.category;
        let sub = p.subcategory;
        if ((!cat || cat === 'jewellery') && sub) {
          cat = sub;
        }
        if (!cat) {
          cat = 'rings';
        }
        if (!sub) {
          sub = cat.toLowerCase();
        }
        return {
          ...p,
          images: Array.isArray(p.images) ? p.images.map(resolveOptimizedMediaUrl) : p.images,
          category: cat.toLowerCase(),
          subcategory: sub.toLowerCase(),
          sku: p.sku || `SOF-${p.id.toUpperCase()}`,
          material: typeof p.material === 'string' ? p.material : (p.material || ''),
          colors: Array.isArray(p.colors) ? p.colors : (Array.isArray(p.colorOptions) ? p.colorOptions : []),
          colorOptions: Array.isArray(p.colorOptions) ? p.colorOptions : (Array.isArray(p.colors) ? p.colors : []),
          plating: p.plating || '',
          isNew: p.isNew !== undefined ? Boolean(p.isNew) : false,
          isSale: Boolean(p.isSale),
          salePrice: typeof p.salePrice === 'number' && !isNaN(p.salePrice) ? Number(p.salePrice) : undefined,
          inStock: p.inStock !== false,
          stockCount: typeof p.stockCount === 'number' ? p.stockCount : 10,
          shippingInfo: p.shippingInfo || 'Nationwide delivery across Pakistan. Estimated 4–5 business days. Cash on delivery available.',
          guaranteeInfo: p.guaranteeInfo || "Covered by SOFYRA's 30-day money-back guarantee, subject to return policy."
        };
      });

      const rawHomepage = parsed.homepage || DEFAULT_STORE.homepage;

      const store: StoreData = {
        homepage: {
          ...DEFAULT_STORE.homepage,
          ...rawHomepage,
          advantagesSection: rawHomepage.advantagesSection || DEFAULT_ADVANTAGES_SECTION
        },
        products,
        categories: Array.isArray(parsed.categories) && parsed.categories.length > 0 ? parsed.categories : DEFAULT_CATEGORIES,
        wornByYou: Array.isArray(parsed.wornByYou) && parsed.wornByYou.length > 0 ? parsed.wornByYou : DEFAULT_WORN_BY_YOU,
        contactInfo: parsed.contactInfo ? { ...DEFAULT_CONTACT_INFO, ...parsed.contactInfo } : DEFAULT_CONTACT_INFO,
        siteSettings: parsed.siteSettings
          ? {
              ...DEFAULT_SITE_SETTINGS,
              ...parsed.siteSettings,
              saleCountdown: {
                ...DEFAULT_SITE_SETTINGS.saleCountdown,
                ...(parsed.siteSettings.saleCountdown || {})
              }
            }
          : DEFAULT_SITE_SETTINGS,
        orders: Array.isArray(parsed.orders) ? parsed.orders : [],
        reviews: Array.isArray(parsed.reviews) ? parsed.reviews : DEFAULT_REVIEWS,
        discounts: Array.isArray(parsed.discounts) && parsed.discounts.length > 0 ? parsed.discounts : DEFAULT_DISCOUNTS
      };

      if (migrateBrokenImages(store)) {
        writeStore(store);
      }

      return store;
    }
  } catch (err) {
    console.error('Failed to read store file:', err);
  }

  // Initialize once if not existing
  writeStore(DEFAULT_STORE);
  return DEFAULT_STORE;
}

function writeStore(data: StoreData): void {
  try {
    fs.writeFileSync(STORE_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to write store file:', err);
  }
}

// ---------------------------------------------------------------------------
// ADMIN AUTHENTICATION LOGIC (Persistent Credentials & Sessions)
// ---------------------------------------------------------------------------
interface AdminAccount {
  id: string;
  email: string;
  passwordHash: string;
  salt: string;
  pinHash?: string;
  pinSalt?: string;
  role: 'admin';
  createdAt: string;
  lastLogin?: string;
}

interface Session {
  token: string;
  email: string;
  role: 'admin';
  createdAt: number;
  expiresAt: number;
}

let activeSessions: Record<string, Session> = {};

// Load sessions from disk
try {
  if (fs.existsSync(SESSIONS_FILE)) {
    activeSessions = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf-8'));
  }
} catch {
  activeSessions = {};
}

function saveSessions() {
  try {
    fs.writeFileSync(SESSIONS_FILE, JSON.stringify(activeSessions, null, 2), 'utf-8');
  } catch (e) {
    console.error('Failed to save sessions:', e);
  }
}

function readAdmin(): AdminAccount | null {
  try {
    if (fs.existsSync(ADMIN_FILE)) {
      const raw = fs.readFileSync(ADMIN_FILE, 'utf-8');
      return JSON.parse(raw);
    }
  } catch (e) {
    console.error('Failed to read admin file:', e);
  }
  return null;
}

function writeAdmin(admin: AdminAccount): void {
  try {
    fs.writeFileSync(ADMIN_FILE, JSON.stringify(admin, null, 2), 'utf-8');
  } catch (e) {
    console.error('Failed to write admin file:', e);
  }
}

function hashSecret(secret: string, salt: string): string {
  return crypto.pbkdf2Sync(secret, salt, 100000, 32, 'sha256').toString('hex');
}

function generateToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

function getSessionFromReq(req: express.Request): Session | null {
  const authHeader = req.headers.authorization;
  let token: string | undefined;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (req.headers['x-admin-token']) {
    token = String(req.headers['x-admin-token']).trim();
  }

  if (!token || !activeSessions[token]) {
    return null;
  }

  const session = activeSessions[token];
  if (Date.now() > session.expiresAt) {
    delete activeSessions[token];
    saveSessions();
    return null;
  }

  return session;
}

function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  const admin = readAdmin();
  if (admin) {
    const session = getSessionFromReq(req);
    if (!session) {
      return res.status(401).json({ error: 'Unauthorized: Admin authentication required' });
    }
  }
  next();
}

// ---------------------------------------------------------------------------
// REST API ROUTES
// ---------------------------------------------------------------------------

// Video format helpers for universal playback across iPhone, Android, and desktop
const SUPPORTED_VIDEO_EXTS = new Set(['mp4', 'mov', 'm4v', 'webm', '3gp']);
const SUPPORTED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/x-m4v',
  'video/m4v',
  'video/webm',
  'video/3gpp',
  'video/x-matroska'
]);
const MAX_STREAM_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1GB streaming ceiling (supports long videos without RAM bloat)

function hasVideoMagicBytes(buffer: Buffer): { matched: boolean; detectedExt?: 'mp4' | 'mov' | 'webm' } {
  if (buffer.length < 12) return { matched: false };

  // WebM / Matroska EBML header: 1A 45 DF A3
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return { matched: true, detectedExt: 'webm' };
  }

  // ISO Base Media / QuickTime box types at bytes 4..8
  const boxType = buffer.subarray(4, 8).toString('ascii');
  if (boxType === 'ftyp') {
    const majorBrand = buffer.subarray(8, 12).toString('ascii');
    if (majorBrand === 'qt  ') {
      return { matched: true, detectedExt: 'mov' };
    }
    return { matched: true, detectedExt: 'mp4' };
  }

  // Classic QuickTime MOV atoms without leading ftyp
  if (boxType === 'moov' || boxType === 'mdat' || boxType === 'wide' || boxType === 'free' || boxType === 'skip' || boxType === 'pnot') {
    return { matched: true, detectedExt: 'mov' };
  }

  return { matched: false };
}

function readFileHeaderBytes(filePath: string, length = 16): Buffer {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buf, 0, length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
}

function streamRequestToTempFile(req: express.Request, destPath: string, maxBytes: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    let settled = false;
    const out = fs.createWriteStream(destPath);

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      req.unpipe(out);
      out.destroy();
      try {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      } catch {}
      reject(err);
    };

    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        const limitErr: any = new Error('Uploaded video exceeds the maximum 1GB streaming limit.');
        limitErr.statusCode = 413;
        fail(limitErr);
      }
    });

    req.on('aborted', () => fail(new Error('Upload connection was aborted before completion.')));
    req.on('error', (err) => fail(err));
    out.on('error', (err) => fail(err));
    out.on('finish', () => {
      if (!settled) {
        settled = true;
        resolve(totalBytes);
      }
    });

    req.pipe(out);
  });
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  pix_fmt?: string;
  width?: number;
  height?: number;
  bit_rate?: string;
  r_frame_rate?: string;
}

function parseFrameRate(rateStr?: string): number {
  if (!rateStr || typeof rateStr !== 'string') return 30;
  const parts = rateStr.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return num / den;
    }
  }
  const single = Number(rateStr);
  return Number.isFinite(single) && single > 0 ? single : 30;
}

async function optimizeVideoFileForWebPlayback(
  tempInputPath: string,
  safeExtHint: string
): Promise<{
  outputPath: string;
  posterPath: string | null;
  ext: string;
  mimeType: string;
  size: number;
  transcoded: boolean;
  cleanupPaths: string[];
}> {
  const tempToken = crypto.randomUUID();
  const tempOutputPath = path.join(os.tmpdir(), `sofyra-vid-out-${tempToken}.mp4`);
  const tempPosterPath = path.join(os.tmpdir(), `sofyra-vid-poster-${tempToken}.jpg`);
  const cleanupPaths = [tempOutputPath, tempPosterPath];

  const ffmpegBin = await resolveMediaBinary('ffmpeg');
  const ffprobeBin = await resolveMediaBinary('ffprobe');

  let videoStream: FfprobeStream | undefined;
  let audioStream: FfprobeStream | undefined;
  let formatBitrate = 0;
  let durationSec = 0;
  let probeSucceeded = false;

  if (ffprobeBin) {
    try {
      const { stdout } = await execFileAsync(
        ffprobeBin,
        [
          '-v', 'error',
          '-show_entries', 'format=format_name,duration,bit_rate',
          '-show_entries', 'stream=codec_type,codec_name,pix_fmt,width,height,bit_rate,r_frame_rate',
          '-of', 'json',
          tempInputPath
        ],
        { timeout: 30000, maxBuffer: 4 * 1024 * 1024 }
      );
      const parsed = JSON.parse(stdout || '{}');
      const streams: FfprobeStream[] = Array.isArray(parsed.streams) ? parsed.streams : [];
      videoStream = streams.find((s) => s.codec_type === 'video');
      audioStream = streams.find((s) => s.codec_type === 'audio');
      formatBitrate = Number(parsed?.format?.bit_rate || 0);
      durationSec = Number(parsed?.format?.duration || 0);
      probeSucceeded = true;
    } catch (probeErr: any) {
      if (probeErr?.code !== 'ENOENT') {
        throw new Error('The selected video file appears corrupted or cannot be read. Please export or re-save it as MP4 or MOV and try again.');
      }
    }
  }

  if (probeSucceeded && !videoStream) {
    const headerBytes = readFileHeaderBytes(tempInputPath, 32);
    const magic = hasVideoMagicBytes(headerBytes);
    if (!magic.matched && !SUPPORTED_VIDEO_EXTS.has(safeExtHint)) {
      throw new Error('The selected file does not contain a valid video track.');
    }
  }

  const inputSize = fs.statSync(tempInputPath).size;
  const vCodec = (videoStream?.codec_name || '').toLowerCase();
  const pixFmt = (videoStream?.pix_fmt || '').toLowerCase();
  const aCodec = (audioStream?.codec_name || '').toLowerCase();
  const width = Number(videoStream?.width || 0);
  const height = Number(videoStream?.height || 0);
  const shortEdge = width > 0 && height > 0 ? Math.min(width, height) : 0;
  const fps = parseFrameRate(videoStream?.r_frame_rate);
  const estimatedBitrate =
    Number(videoStream?.bit_rate || 0) ||
    formatBitrate ||
    (durationSec > 0 ? Math.round((inputSize * 8) / durationSec) : 0);

  const isWebResolution = shortEdge === 0 || shortEdge <= 1080;
  const isWebBitrate = estimatedBitrate === 0 || estimatedBitrate <= 2_500_000;
  const isWebFps = fps <= 32;
  const isCompatibleH264 =
    vCodec === 'h264' && (pixFmt === 'yuv420p' || pixFmt === 'yuvj420p' || pixFmt === '');
  const isCompatibleAudio = !audioStream || aCodec === 'aac' || aCodec === 'mp3';

  if (ffmpegBin) {
    try {
      if (probeSucceeded && isCompatibleH264 && isWebResolution && isWebBitrate && isWebFps && isCompatibleAudio) {
        // Lossless remux with moov faststart (instant start, preserves 100% quality)
        await execFileAsync(
          ffmpegBin,
          [
            '-y',
            '-i', tempInputPath,
            '-map', '0:v:0',
            '-map', '0:a:0?',
            '-c', 'copy',
            '-movflags', '+faststart',
            tempOutputPath
          ],
          { timeout: 120000, maxBuffer: 10 * 1024 * 1024 }
        );
        if (fs.existsSync(tempOutputPath) && fs.statSync(tempOutputPath).size > 0) {
          const posterOk = await generateVideoPosterFile(tempOutputPath, tempPosterPath);
          return {
            outputPath: tempOutputPath,
            posterPath: posterOk ? tempPosterPath : null,
            ext: 'mp4',
            mimeType: 'video/mp4',
            size: fs.statSync(tempOutputPath).size,
            transcoded: false,
            cleanupPaths
          };
        }
      } else if (probeSucceeded && isCompatibleH264 && isWebResolution && isWebBitrate && isWebFps && !isCompatibleAudio) {
        // Lossless video copy + convert audio (e.g. PCM/ALAC/Spatial from iPhone MOV) to stereo AAC
        await execFileAsync(
          ffmpegBin,
          [
            '-y',
            '-i', tempInputPath,
            '-map', '0:v:0',
            '-map', '0:a:0?',
            '-c:v', 'copy',
            '-c:a', 'aac',
            '-b:a', '128k',
            '-ac', '2',
            '-movflags', '+faststart',
            tempOutputPath
          ],
          { timeout: 180000, maxBuffer: 10 * 1024 * 1024 }
        );
        if (fs.existsSync(tempOutputPath) && fs.statSync(tempOutputPath).size > 0) {
          const posterOk = await generateVideoPosterFile(tempOutputPath, tempPosterPath);
          return {
            outputPath: tempOutputPath,
            posterPath: posterOk ? tempPosterPath : null,
            ext: 'mp4',
            mimeType: 'video/mp4',
            size: fs.statSync(tempOutputPath).size,
            transcoded: true,
            cleanupPaths
          };
        }
      } else if (probeSucceeded || safeExtHint !== 'mp4') {
        const vfFilter =
          "scale='if(gt(min(iw,ih),1080),if(lt(iw,ih),1080,-2),trunc(iw/2)*2)':'if(gt(min(iw,ih),1080),if(lt(iw,ih),-2,1080),trunc(ih/2)*2)'";
        const ffmpegArgs = [
          '-y',
          '-i', tempInputPath,
          '-map', '0:v:0',
          '-map', '0:a:0?',
          '-c:v', 'libx264',
          '-crf', '23',
          '-preset', 'veryfast',
          '-maxrate', '2000k',
          '-bufsize', '4000k',
          '-g', '48',
          '-keyint_min', '48',
          '-sc_threshold', '0',
          '-pix_fmt', 'yuv420p',
          '-profile:v', 'high',
          '-level:v', '4.1',
          '-vf', vfFilter,
          ...(fps > 32 ? ['-r', '30'] : []),
          '-c:a', 'aac',
          '-b:a', '128k',
          '-ac', '2',
          '-channel_layout', 'stereo',
          '-movflags', '+faststart',
          tempOutputPath
        ];

        let transcodeSuccess = false;
        try {
          await execFileAsync(ffmpegBin, ffmpegArgs, {
            timeout: 480000,
            maxBuffer: 10 * 1024 * 1024
          });
          transcodeSuccess = fs.existsSync(tempOutputPath) && fs.statSync(tempOutputPath).size > 0;
        } catch (primaryErr: any) {
          console.error('[SOFYRA Video] Primary FFmpeg transcode failed (stderr):', primaryErr?.stderr || primaryErr?.message);
          // Try simplified fallback transcode without scale filter / bitrate ceiling
          const fallbackArgs = [
            '-y',
            '-i', tempInputPath,
            '-c:v', 'libx264',
            '-preset', 'veryfast',
            '-pix_fmt', 'yuv420p',
            '-c:a', 'aac',
            '-ac', '2',
            '-movflags', '+faststart',
            tempOutputPath
          ];
          try {
            await execFileAsync(ffmpegBin, fallbackArgs, {
              timeout: 480000,
              maxBuffer: 10 * 1024 * 1024
            });
            transcodeSuccess = fs.existsSync(tempOutputPath) && fs.statSync(tempOutputPath).size > 0;
          } catch (fallbackErr: any) {
            console.error('[SOFYRA Video] Fallback FFmpeg transcode failed (stderr):', fallbackErr?.stderr || fallbackErr?.message);
          }
        }

        if (transcodeSuccess) {
          const posterOk = await generateVideoPosterFile(tempOutputPath, tempPosterPath);
          return {
            outputPath: tempOutputPath,
            posterPath: posterOk ? tempPosterPath : null,
            ext: 'mp4',
            mimeType: 'video/mp4',
            size: fs.statSync(tempOutputPath).size,
            transcoded: true,
            cleanupPaths
          };
        }
      }
    } catch (ffmpegErr: any) {
      console.error('[SOFYRA Video] FFmpeg conversion execution error:', ffmpegErr?.stderr || ffmpegErr?.message, 'code:', ffmpegErr?.code);
      if (ffmpegErr?.code !== 'ENOENT') {
        const headerBytes = readFileHeaderBytes(tempInputPath, 32);
        const magic = hasVideoMagicBytes(headerBytes);
        if (magic.matched || SUPPORTED_VIDEO_EXTS.has(safeExtHint)) {
          const posterOk = await generateVideoPosterFile(tempInputPath, tempPosterPath);
          return {
            outputPath: tempInputPath,
            posterPath: posterOk ? tempPosterPath : null,
            ext: safeExtHint === 'mov' ? 'mov' : 'mp4',
            mimeType: safeExtHint === 'mov' ? 'video/quicktime' : 'video/mp4',
            size: inputSize,
            transcoded: false,
            cleanupPaths
          };
        }
        throw new Error('Could not convert this video for cross-device web playback. Please verify the file is a valid video and try again.');
      }
    }
  }

  const fallbackMime =
    safeExtHint === 'mov'
      ? 'video/quicktime'
      : safeExtHint === 'webm'
      ? 'video/webm'
      : 'video/mp4';
  return {
    outputPath: tempInputPath,
    posterPath: null,
    ext: safeExtHint,
    mimeType: fallbackMime,
    size: inputSize,
    transcoded: false,
    cleanupPaths
  };
}

let legacyVideoSweepRunning = false;
async function optimizeExistingLegacyVideos(): Promise<void> {
  if (legacyVideoSweepRunning) return;
  legacyVideoSweepRunning = true;
  try {
    const ffmpegBin = await resolveMediaBinary('ffmpeg');
    if (!ffmpegBin) return;

    const files = new Set<string>();
    try {
      for (const f of fs.readdirSync(DATA_UPLOADS_DIR)) files.add(f);
    } catch {}
    try {
      for (const f of fs.readdirSync(UPLOADS_DIR)) files.add(f);
    } catch {}

    const mediaStore = readMediaStore();
    const distUploadsDir = path.join(process.cwd(), 'dist', 'uploads');
    let storeModified = false;

    for (const file of files) {
      const extMatch = file.match(/^([a-zA-Z0-9._-]+)\.(mov|m4v|webm|3gp|mp4)$/i);
      if (!extMatch) continue;
      const base = extMatch[1];
      const ext = extMatch[2].toLowerCase();

      const dataSrc = path.join(DATA_UPLOADS_DIR, file);
      const publicSrc = path.join(UPLOADS_DIR, file);
      const srcPath = fs.existsSync(dataSrc) ? dataSrc : (fs.existsSync(publicSrc) ? publicSrc : null);
      if (!srcPath) continue;

      // 1. Ensure companion .mp4 exists for any legacy .mov/.m4v/.webm/.3gp
      const mp4Name = `${base}.mp4`;
      const mp4DataPath = path.join(DATA_UPLOADS_DIR, mp4Name);
      const mp4PublicPath = path.join(UPLOADS_DIR, mp4Name);

      if (ext !== 'mp4' && !fs.existsSync(mp4DataPath) && !fs.existsSync(mp4PublicPath)) {
        try {
          const optimized = await optimizeVideoFileForWebPlayback(srcPath, ext);
          try {
            if (optimized.outputPath && fs.existsSync(optimized.outputPath) && optimized.ext === 'mp4') {
              fs.copyFileSync(optimized.outputPath, mp4DataPath);
              try { fs.copyFileSync(mp4DataPath, mp4PublicPath); } catch {}
              if (fs.existsSync(distUploadsDir)) {
                try { fs.copyFileSync(mp4DataPath, path.join(distUploadsDir, mp4Name)); } catch {}
              }
              mediaStore[mp4Name] = {
                filename: mp4Name,
                contentType: 'video/mp4',
                size: fs.statSync(mp4DataPath).size,
                createdAt: new Date().toISOString(),
                originalName: mp4Name
              };
              storeModified = true;
            }
          } finally {
            for (const p of optimized.cleanupPaths) {
              try { if (p && p !== srcPath && fs.existsSync(p)) fs.unlinkSync(p); } catch {}
            }
          }
        } catch (err) {
          console.error(`Legacy video optimization skipped for ${file}:`, err);
        }
      }

      // 2. Ensure companion .poster.jpg exists for every video
      const posterName = `${base}.poster.jpg`;
      const posterDataPath = path.join(DATA_UPLOADS_DIR, posterName);
      const posterPublicPath = path.join(UPLOADS_DIR, posterName);
      if (!fs.existsSync(posterDataPath) && !fs.existsSync(posterPublicPath)) {
        const videoSourceForPoster = fs.existsSync(mp4DataPath) ? mp4DataPath : srcPath;
        const ok = await generateVideoPosterFile(videoSourceForPoster, posterDataPath);
        if (ok && fs.existsSync(posterDataPath)) {
          try { fs.copyFileSync(posterDataPath, posterPublicPath); } catch {}
          if (fs.existsSync(distUploadsDir)) {
            try { fs.copyFileSync(posterDataPath, path.join(distUploadsDir, posterName)); } catch {}
          }
          const posterBuf = fs.readFileSync(posterDataPath);
          mediaStore[posterName] = {
            filename: posterName,
            contentType: 'image/jpeg',
            size: posterBuf.length,
            dataBase64: posterBuf.toString('base64'),
            createdAt: new Date().toISOString(),
            originalName: posterName
          };
          storeModified = true;
        }
      }
    }

    if (storeModified) {
      writeMediaStore(mediaStore);
    }
  } catch (err) {
    console.error('Background legacy video optimization failed:', err);
  } finally {
    legacyVideoSweepRunning = false;
  }
}

// 1. Media Upload Endpoint (Supports JSON base64 images & streamed MP4/MOV/M4V/WebM videos)
app.post(
  '/api/upload',
  requireAdmin,
  async (req, res) => {
    req.setTimeout(600000);
    res.setTimeout(600000);

    const tempPathsToClean: string[] = [];
    try {
      const contentTypeHeader = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const isJsonBody = contentTypeHeader === 'application/json' || (!contentTypeHeader && req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body));

      let mimeType = 'image/jpeg';
      let rawFilename: string | undefined;
      let isVideo = false;
      let base64DataForStore: string | undefined;
      let videoExtHint = 'mp4';
      let sourceMediaPath: string | null = null;
      let sourcePosterPath: string | null = null;
      let imageBuffer: Buffer | null = null;

      if (!isJsonBody) {
        // Raw binary stream upload (zero large RAM buffering, supports long & large videos)
        const headerName = req.headers['x-file-name'];
        if (typeof headerName === 'string' && headerName.trim()) {
          try {
            rawFilename = decodeURIComponent(headerName.trim());
          } catch {
            rawFilename = headerName.trim();
          }
        } else if (typeof req.query.filename === 'string') {
          rawFilename = req.query.filename;
        }

        const extFromName = rawFilename ? path.extname(rawFilename).replace('.', '').toLowerCase() : '';
        const initialExt = SUPPORTED_VIDEO_EXTS.has(extFromName) ? extFromName : 'mp4';
        const tempRawPath = path.join(os.tmpdir(), `sofyra-vid-in-${crypto.randomUUID()}.${initialExt}`);
        tempPathsToClean.push(tempRawPath);

        const bytesReceived = await streamRequestToTempFile(req, tempRawPath, MAX_STREAM_UPLOAD_BYTES);
        if (bytesReceived === 0) {
          return res.status(400).json({
            error: 'Uploaded video file is empty. If selecting from iCloud on iPhone, ensure the video is downloaded first.'
          });
        }

        const headerBytes = readFileHeaderBytes(tempRawPath, 16);
        const magic = hasVideoMagicBytes(headerBytes);
        const isAllowedExt = SUPPORTED_VIDEO_EXTS.has(extFromName);
        const isAllowedMime = SUPPORTED_VIDEO_MIMES.has(contentTypeHeader) || contentTypeHeader.startsWith('video/');

        if (!isAllowedExt && !isAllowedMime && !magic.matched) {
          return res.status(400).json({
            error: 'Unsupported video format. Please upload MP4, MOV, M4V, or WebM videos.'
          });
        }

        videoExtHint = isAllowedExt
          ? extFromName
          : magic.detectedExt ||
            (contentTypeHeader === 'video/quicktime'
              ? 'mov'
              : contentTypeHeader === 'video/webm'
              ? 'webm'
              : contentTypeHeader.includes('m4v')
              ? 'm4v'
              : 'mp4');

        const optimized = await optimizeVideoFileForWebPlayback(tempRawPath, videoExtHint);
        tempPathsToClean.push(...optimized.cleanupPaths);
        sourceMediaPath = optimized.outputPath;
        sourcePosterPath = optimized.posterPath;
        videoExtHint = optimized.ext;
        mimeType = optimized.mimeType;
        isVideo = true;
      } else {
        const { image, filename } = req.body || {};
        rawFilename = filename;
        if (!image || typeof image !== 'string') {
          return res.status(400).json({ error: 'Missing media data' });
        }

        let base64Data = image;
        if (image.includes(';base64,')) {
          const parts = image.split(';base64,');
          const prefix = parts[0];
          base64Data = parts[1];
          const mimeMatch = prefix.match(/data:([a-zA-Z0-9\/+-]+)/);
          if (mimeMatch) {
            mimeType = mimeMatch[1];
          }
        } else if (image.startsWith('data:')) {
          const commaIndex = image.indexOf(',');
          if (commaIndex !== -1) {
            base64Data = image.substring(commaIndex + 1);
          }
        }

        base64Data = base64Data.replace(/\s/g, '');
        const decodedBuf = Buffer.from(base64Data, 'base64');

        if (decodedBuf.length === 0) {
          return res.status(400).json({ error: 'Uploaded media data is empty or invalid' });
        }

        const extFromName = rawFilename ? path.extname(rawFilename).replace('.', '').toLowerCase() : '';
        isVideo = mimeType.startsWith('video/') || SUPPORTED_VIDEO_EXTS.has(extFromName);
        if (!isVideo) {
          imageBuffer = decodedBuf;
          base64DataForStore = base64Data;
        } else {
          const hint = SUPPORTED_VIDEO_EXTS.has(extFromName)
            ? extFromName
            : mimeType.includes('quicktime')
            ? 'mov'
            : mimeType.includes('webm')
            ? 'webm'
            : mimeType.includes('m4v')
            ? 'm4v'
            : 'mp4';
          const tempRawPath = path.join(os.tmpdir(), `sofyra-vid-in-${crypto.randomUUID()}.${hint}`);
          tempPathsToClean.push(tempRawPath);
          fs.writeFileSync(tempRawPath, decodedBuf);

          const optimized = await optimizeVideoFileForWebPlayback(tempRawPath, hint);
          tempPathsToClean.push(...optimized.cleanupPaths);
          sourceMediaPath = optimized.outputPath;
          sourcePosterPath = optimized.posterPath;
          videoExtHint = optimized.ext;
          mimeType = optimized.mimeType;
        }
      }

      let ext = isVideo ? videoExtHint : 'jpg';
      if (!isVideo) {
        if (mimeType.includes('png')) ext = 'png';
        else if (mimeType.includes('webp')) ext = 'webp';
        else if (mimeType.includes('gif')) ext = 'gif';
        else if (mimeType.includes('svg')) ext = 'svg';
        else if (rawFilename && /\.(png|jpe?g|webp|gif|svg)$/i.test(rawFilename)) {
          const match = rawFilename.match(/\.(png|jpe?g|webp|gif|svg)$/i);
          if (match) ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
        }
      }

      const baseOnly = rawFilename ? path.basename(rawFilename, path.extname(rawFilename)) : (isVideo ? 'video' : 'img');
      const safeName = baseOnly.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || (isVideo ? 'video' : 'img');
      const fileIdBase = `sofyra-${safeName}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const uniqueFilename = `${fileIdBase}.${ext}`;

      const dataFilePath = path.join(DATA_UPLOADS_DIR, uniqueFilename);
      const publicFilePath = path.join(UPLOADS_DIR, uniqueFilename);
      const distUploadsDir = path.join(process.cwd(), 'dist', 'uploads');

      let finalSize = 0;
      if (isVideo && sourceMediaPath) {
        fs.copyFileSync(sourceMediaPath, dataFilePath);
        finalSize = fs.statSync(dataFilePath).size;
        try {
          fs.copyFileSync(dataFilePath, publicFilePath);
        } catch {}
        if (fs.existsSync(distUploadsDir)) {
          try {
            fs.copyFileSync(dataFilePath, path.join(distUploadsDir, uniqueFilename));
          } catch {}
        }
      } else if (imageBuffer) {
        fs.writeFileSync(dataFilePath, imageBuffer);
        finalSize = imageBuffer.length;
        try {
          fs.writeFileSync(publicFilePath, imageBuffer);
        } catch {}
        if (fs.existsSync(distUploadsDir)) {
          try {
            fs.writeFileSync(path.join(distUploadsDir, uniqueFilename), imageBuffer);
          } catch {}
        }
      }

      // Persist companion JPEG poster thumbnail if generated
      let posterUrl: string | undefined;
      const mediaStore = readMediaStore();
      if (isVideo && sourcePosterPath && fs.existsSync(sourcePosterPath)) {
        const posterFilename = `${fileIdBase}.poster.jpg`;
        const posterDataPath = path.join(DATA_UPLOADS_DIR, posterFilename);
        const posterPublicPath = path.join(UPLOADS_DIR, posterFilename);
        fs.copyFileSync(sourcePosterPath, posterDataPath);
        try {
          fs.copyFileSync(posterDataPath, posterPublicPath);
        } catch {}
        if (fs.existsSync(distUploadsDir)) {
          try {
            fs.copyFileSync(posterDataPath, path.join(distUploadsDir, posterFilename));
          } catch {}
        }
        const posterBuf = fs.readFileSync(posterDataPath);
        mediaStore[posterFilename] = {
          filename: posterFilename,
          contentType: 'image/jpeg',
          size: posterBuf.length,
          dataBase64: posterBuf.toString('base64'),
          createdAt: new Date().toISOString(),
          originalName: posterFilename
        };
        posterUrl = `/uploads/${posterFilename}`;
      }

      mediaStore[uniqueFilename] = {
        filename: uniqueFilename,
        contentType: mimeType,
        size: finalSize,
        ...(base64DataForStore ? { dataBase64: base64DataForStore } : {}),
        createdAt: new Date().toISOString(),
        originalName: rawFilename || uniqueFilename
      };
      writeMediaStore(mediaStore);

      const mediaUrl = `/uploads/${uniqueFilename}`;
      return res.json({
        success: true,
        url: mediaUrl,
        ...(posterUrl ? { posterUrl } : {}),
        filename: uniqueFilename,
        mediaType: isVideo ? 'video' : 'image'
      });
    } catch (err: any) {
      console.error('Media upload error:', err);
      const status =
        err?.statusCode === 413
          ? 413
          : typeof err?.message === 'string' &&
            (err.message.includes('video') || err.message.includes('format') || err.message.includes('corrupted') || err.message.includes('empty'))
          ? 400
          : 500;
      return res.status(status).json({
        error: err.message || 'Failed to process media upload'
      });
    } finally {
      for (const p of tempPathsToClean) {
        try {
          if (p && fs.existsSync(p)) fs.unlinkSync(p);
        } catch {}
      }
    }
  }
);

// Companion fallback poster upload endpoint (used if browser extracts a poster thumbnail directly)
app.post('/api/upload-poster', requireAdmin, (req, res) => {
  try {
    const { videoUrl, image } = req.body || {};
    if (typeof videoUrl !== 'string' || typeof image !== 'string') {
      return res.status(400).json({ error: 'Missing videoUrl or poster image' });
    }
    const cleanUrl = videoUrl.trim().split('#')[0].split('?')[0];
    const match = cleanUrl.match(/^\/uploads\/([a-zA-Z0-9_-]+)\.(mp4|m4v|mov|webm|3gp)$/i);
    if (!match) {
      return res.status(400).json({ error: 'Invalid target video URL' });
    }

    const base64Part = image.includes(';base64,') ? image.split(';base64,')[1] : image;
    const posterBuf = Buffer.from(base64Part.replace(/\s/g, ''), 'base64');
    if (posterBuf.length < 4 || posterBuf[0] !== 0xff || posterBuf[1] !== 0xd8 || posterBuf[2] !== 0xff) {
      return res.status(400).json({ error: 'Invalid JPEG poster data' });
    }

    const posterFilename = `${match[1]}.poster.jpg`;
    const posterDataPath = path.join(DATA_UPLOADS_DIR, posterFilename);
    const posterPublicPath = path.join(UPLOADS_DIR, posterFilename);
    const distUploadsDir = path.join(process.cwd(), 'dist', 'uploads');

    fs.writeFileSync(posterDataPath, posterBuf);
    try { fs.writeFileSync(posterPublicPath, posterBuf); } catch {}
    if (fs.existsSync(distUploadsDir)) {
      try { fs.writeFileSync(path.join(distUploadsDir, posterFilename), posterBuf); } catch {}
    }

    const mediaStore = readMediaStore();
    mediaStore[posterFilename] = {
      filename: posterFilename,
      contentType: 'image/jpeg',
      size: posterBuf.length,
      dataBase64: posterBuf.toString('base64'),
      createdAt: new Date().toISOString(),
      originalName: posterFilename
    };
    writeMediaStore(mediaStore);

    return res.json({ success: true, posterUrl: `/uploads/${posterFilename}` });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to save poster' });
  }
});

// 2. Homepage Content
app.get('/api/homepage', (req, res) => {
  const store = readStore();
  res.json(store.homepage);
});

app.put('/api/homepage', requireAdmin, (req, res) => {
  const updatedHomepage = req.body;
  if (!updatedHomepage || typeof updatedHomepage !== 'object') {
    return res.status(400).json({ error: 'Invalid homepage content payload' });
  }

  const store = readStore();
  const currentHp = store.homepage || {};
  store.homepage = {
    ...currentHp,
    ...updatedHomepage,
    hero: { ...(currentHp.hero || {}), ...(updatedHomepage.hero || {}) },
    categories: { ...(currentHp.categories || {}), ...(updatedHomepage.categories || {}) },
    editorial: { ...(currentHp.editorial || {}), ...(updatedHomepage.editorial || {}) },
    advantages: { ...(currentHp.advantages || {}), ...(updatedHomepage.advantages || {}) },
    advantagesSection: updatedHomepage.advantagesSection || currentHp.advantagesSection || DEFAULT_ADVANTAGES_SECTION,
    aboutSofyra: { ...(currentHp.aboutSofyra || {}), ...(updatedHomepage.aboutSofyra || {}) },
    contactPage: { ...(currentHp.contactPage || {}), ...(updatedHomepage.contactPage || {}) }
  };
  writeStore(store);

  res.json({ success: true, homepage: store.homepage });
});

app.post('/api/homepage', requireAdmin, (req, res) => {
  const updatedHomepage = req.body;
  if (!updatedHomepage || typeof updatedHomepage !== 'object') {
    return res.status(400).json({ error: 'Invalid homepage content payload' });
  }

  const store = readStore();
  const currentHp = store.homepage || {};
  store.homepage = {
    ...currentHp,
    ...updatedHomepage,
    hero: { ...(currentHp.hero || {}), ...(updatedHomepage.hero || {}) },
    categories: { ...(currentHp.categories || {}), ...(updatedHomepage.categories || {}) },
    editorial: { ...(currentHp.editorial || {}), ...(updatedHomepage.editorial || {}) },
    advantages: { ...(currentHp.advantages || {}), ...(updatedHomepage.advantages || {}) },
    advantagesSection: updatedHomepage.advantagesSection || currentHp.advantagesSection || DEFAULT_ADVANTAGES_SECTION,
    aboutSofyra: { ...(currentHp.aboutSofyra || {}), ...(updatedHomepage.aboutSofyra || {}) },
    contactPage: { ...(currentHp.contactPage || {}), ...(updatedHomepage.contactPage || {}) }
  };
  writeStore(store);

  res.json({ success: true, homepage: store.homepage });
});

// 3. Products
app.get('/api/products', (req, res) => {
  const store = readStore();
  res.json(store.products);
});

app.post('/api/products', requireAdmin, (req, res) => {
  // If array is passed, perform bulk save matching PUT /api/products
  if (Array.isArray(req.body)) {
    const store = readStore();
    store.products = req.body;
    writeStore(store);
    return res.json({ success: true, products: store.products });
  }

  const productData = req.body;
  if (!productData || !productData.name) {
    return res.status(400).json({ error: 'Product name is required' });
  }

  const store = readStore();
  const id = productData.id || `prod-${Date.now()}`;
  const slug = productData.slug || productData.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  
  const newProduct = {
    id,
    slug,
    name: productData.name,
    subtitle: productData.subtitle || '',
    category: productData.category || 'jewellery',
    subcategory: productData.subcategory || (productData.category === 'rings' ? 'rings' : (productData.category || '')),
    price: Number(productData.price) || 1000,
    compareAtPrice: productData.compareAtPrice ? Number(productData.compareAtPrice) : undefined,
    discountPercent: productData.discountPercent ? Number(productData.discountPercent) : (
      productData.compareAtPrice && productData.compareAtPrice > productData.price
        ? Math.round(((productData.compareAtPrice - productData.price) / productData.compareAtPrice) * 100)
        : undefined
    ),
    description: productData.description || '',
    details: Array.isArray(productData.details) ? productData.details : (
      typeof productData.details === 'string'
        ? productData.details.split('\n').map((s: string) => s.trim()).filter(Boolean)
        : []
    ),
    material: typeof productData.material === 'string' ? productData.material : (productData.material || ''),
    colors: Array.isArray(productData.colors) ? productData.colors : (Array.isArray(productData.colorOptions) ? productData.colorOptions : []),
    colorOptions: Array.isArray(productData.colorOptions) ? productData.colorOptions : (Array.isArray(productData.colors) ? productData.colors : []),
    plating: productData.plating || '',
    stone: productData.stone || '',
    dimensions: productData.dimensions || '',
    careInfo: productData.careInfo || 'To preserve your jewellery brilliance, avoid direct contact with perfumes and chlorinated water. Store safely in your SOFYRA pouch.',
    shippingInfo: productData.shippingInfo || 'Nationwide delivery across Pakistan in 4-5 business days. Cash on delivery is available.',
    guaranteeInfo: productData.guaranteeInfo || "Covered by SOFYRA's 30-day money-back guarantee, subject to our return policy.",
    sku: productData.sku || `SOF-${id.toUpperCase()}`,
    stockCount: typeof productData.stockCount === 'number' ? productData.stockCount : 10,
    inStock: productData.inStock !== false,
    isNew: Boolean(productData.isNew),
    isSale: Boolean(productData.isSale),
    salePrice: typeof productData.salePrice === 'number' && !isNaN(productData.salePrice) ? Number(productData.salePrice) : (productData.salePrice ? Number(productData.salePrice) : undefined),
    isFeatured: Boolean(productData.isFeatured),
    isBestseller: Boolean(productData.isBestseller),
    images: Array.isArray(productData.images) && productData.images.length > 0
      ? productData.images
      : ['https://images.unsplash.com/photo-1605100804763-247f67b3557e?q=85&w=900&auto=format&fit=crop'],
    wornByYouMedia: Array.isArray(productData.wornByYouMedia) ? productData.wornByYouMedia : [],
    variants: productData.variants || [],
    rating: productData.rating || 5,
    reviewCount: productData.reviewCount || 0,
    createdAt: productData.createdAt || new Date().toISOString()
  };

  const existingIdx = store.products.findIndex((p: any) => p.id === id || p.slug === slug);
  if (existingIdx >= 0) {
    store.products[existingIdx] = { ...store.products[existingIdx], ...newProduct };
  } else {
    store.products.unshift(newProduct);
  }
  writeStore(store);

  res.json({ success: true, product: newProduct });
});

app.put('/api/products', requireAdmin, (req, res) => {
  const products = req.body;
  if (!Array.isArray(products)) {
    return res.status(400).json({ error: 'Expected an array of products' });
  }

  const store = readStore();
  store.products = products;
  writeStore(store);

  res.json({ success: true, products: store.products });
});

app.patch('/api/products/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const updates = req.body;
  const store = readStore();
  const index = store.products.findIndex(p => p.id === id);
  if (index === -1) {
    return res.status(404).json({ error: 'Product not found' });
  }

  store.products[index] = { ...store.products[index], ...updates };
  writeStore(store);

  res.json({ success: true, product: store.products[index] });
});

app.delete('/api/products/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const store = readStore();
  store.products = store.products.filter(p => p.id !== id);
  writeStore(store);

  res.json({ success: true, message: 'Product removed' });
});

// 4. Categories & Subcategories
app.get('/api/categories', (req, res) => {
  const store = readStore();
  res.json(store.categories);
});

app.put('/api/categories', requireAdmin, (req, res) => {
  const categories = req.body;
  if (!Array.isArray(categories)) {
    return res.status(400).json({ error: 'Expected an array of categories' });
  }

  const store = readStore();
  store.categories = categories;
  writeStore(store);

  res.json({ success: true, categories: store.categories });
});

app.post('/api/categories', requireAdmin, (req, res) => {
  // If array is passed, perform bulk save matching PUT /api/categories
  if (Array.isArray(req.body)) {
    const store = readStore();
    store.categories = req.body;
    writeStore(store);
    return res.json({ success: true, categories: store.categories });
  }

  const newCat = req.body;
  if (!newCat || !newCat.name) {
    return res.status(400).json({ error: 'Category name is required' });
  }

  const store = readStore();
  const id = newCat.id || `cat-${Date.now()}`;
  const slug = newCat.slug || newCat.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  
  const existingIdx = store.categories.findIndex((c: any) => c.id === id || c.slug === slug);
  const existing = existingIdx >= 0 ? store.categories[existingIdx] : {};

  const heroImage = newCat.heroImage !== undefined ? newCat.heroImage : (newCat.image || existing.heroImage || '');
  const image = newCat.image !== undefined ? newCat.image : (newCat.heroImage || existing.image || '');

  const categoryItem = {
    ...existing,
    ...newCat,
    id,
    name: newCat.name,
    slug,
    heroImage,
    image,
    description: newCat.description !== undefined ? newCat.description : (existing.description || ''),
    eyebrowText: newCat.eyebrowText || existing.eyebrowText || 'SOFYRA FINE COLLECTION',
    heroTitle: newCat.heroTitle || existing.heroTitle || newCat.name.toUpperCase(),
    heroSubtitle: newCat.heroSubtitle !== undefined ? newCat.heroSubtitle : existing.heroSubtitle,
    tagline: newCat.tagline !== undefined ? newCat.tagline : existing.tagline,
    displayOrder: newCat.displayOrder !== undefined ? Number(newCat.displayOrder) : (existing.displayOrder || 1),
    order: newCat.order !== undefined ? Number(newCat.order) : (existing.order || 1),
    enabled: newCat.enabled !== undefined ? newCat.enabled : (existing.enabled !== undefined ? existing.enabled : true),
    hidden: newCat.hidden !== undefined ? newCat.hidden : false,
    subcategories: Array.isArray(newCat.subcategories) ? newCat.subcategories : (existing.subcategories || [])
  };

  if (existingIdx >= 0) {
    store.categories[existingIdx] = categoryItem;
  } else {
    store.categories.push(categoryItem);
  }

  // Also sync image to store.homepage.categories if it matches a core homepage category slug
  if (store.homepage?.categories && (slug in store.homepage.categories)) {
    const updatedImg = heroImage || image;
    if (updatedImg) {
      store.homepage.categories[slug] = {
        ...store.homepage.categories[slug],
        image: updatedImg
      };
    }
  }

  writeStore(store);

  res.json({ success: true, category: categoryItem });
});

app.delete('/api/categories/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const store = readStore();
  store.categories = store.categories.filter(c => c.id !== id && c.slug !== id);
  writeStore(store);

  res.json({ success: true });
});

// 5. Worn By You
app.get('/api/worn-by-you', (req, res) => {
  const store = readStore();
  res.json(store.wornByYou);
});

app.put('/api/worn-by-you', requireAdmin, (req, res) => {
  const items = req.body;
  if (!Array.isArray(items)) {
    return res.status(400).json({ error: 'Expected array of Worn By You items' });
  }

  const store = readStore();
  store.wornByYou = items;
  writeStore(store);

  res.json({ success: true, wornByYou: store.wornByYou });
});

app.post('/api/worn-by-you', requireAdmin, (req, res) => {
  // If array is passed, perform bulk save matching PUT /api/worn-by-you
  if (Array.isArray(req.body)) {
    const store = readStore();
    store.wornByYou = req.body;
    writeStore(store);
    return res.json({ success: true, wornByYou: store.wornByYou });
  }

  const item = req.body;
  if (!item || !item.mediaUrl) {
    return res.status(400).json({ error: 'Media URL is required' });
  }

  const store = readStore();
  const newItem = {
    id: item.id || `wby-${Date.now()}`,
    type: item.type || 'image',
    mediaUrl: item.mediaUrl,
    thumbnailUrl: item.thumbnailUrl || item.mediaUrl,
    caption: item.caption || '',
    productId: item.productId || '',
    productName: item.productName || '',
    order: typeof item.order === 'number' ? item.order : store.wornByYou.length + 1
  };

  store.wornByYou.push(newItem);
  writeStore(store);

  res.json({ success: true, item: newItem });
});

app.delete('/api/worn-by-you/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const store = readStore();
  store.wornByYou = store.wornByYou.filter(item => item.id !== id);
  writeStore(store);

  res.json({ success: true });
});

// 6. Contact Information
app.get('/api/contact-info', (req, res) => {
  const store = readStore();
  res.json(store.contactInfo);
});

app.put('/api/contact-info', requireAdmin, (req, res) => {
  const updates = req.body;
  if (!updates || typeof updates !== 'object') {
    return res.status(400).json({ error: 'Invalid contact info' });
  }

  const store = readStore();
  store.contactInfo = { ...store.contactInfo, ...updates };
  writeStore(store);

  res.json({ success: true, contactInfo: store.contactInfo });
});

app.post('/api/contact-info', requireAdmin, (req, res) => {
  const updates = req.body;
  if (!updates || typeof updates !== 'object') {
    return res.status(400).json({ error: 'Invalid contact info' });
  }

  const store = readStore();
  store.contactInfo = { ...store.contactInfo, ...updates };
  writeStore(store);

  res.json({ success: true, contactInfo: store.contactInfo });
});

// 7. Site Settings (Why Sofyra, Money Back Guarantee, Accordions, Benefits Row)
app.get('/api/site-settings', (req, res) => {
  const store = readStore();
  res.json(store.siteSettings || {});
});

function sanitizeSaleCountdownUpdate(raw: any, existing: any) {
  if (!raw || typeof raw !== 'object') return { error: 'Invalid sale countdown configuration' };
  const merged = {
    ...DEFAULT_SITE_SETTINGS.saleCountdown,
    ...(existing || {}),
    ...raw
  };
  const enabled = Boolean(merged.enabled);
  const title = String(merged.title || '').trim() || 'LIMITED TIME SALE';
  const discountCode = String(merged.discountCode || '').trim().toUpperCase();
  const discountPercentage = Number(merged.discountPercentage);
  const startAt = typeof merged.startAt === 'string' ? merged.startAt.trim() : '';
  const endAt = typeof merged.endAt === 'string' ? merged.endAt.trim() : '';

  if (enabled) {
    if (!discountCode) {
      return { error: 'Discount code is required when enabling Sale Countdown' };
    }
    if (!Number.isFinite(discountPercentage) || discountPercentage < 1 || discountPercentage > 100) {
      return { error: 'Discount percentage must be between 1 and 100' };
    }
    if (!startAt || !endAt) {
      return { error: 'Sale start and end date/time (PKT) are required when enabling Sale Countdown' };
    }
  }

  if (startAt || endAt) {
    const startMs = Date.parse(startAt);
    const endMs = Date.parse(endAt);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      return { error: 'Invalid sale start or end date/time' };
    }
    if (endMs <= startMs) {
      return { error: 'Sale end date & time must be after start date & time' };
    }
  }

  return {
    value: {
      enabled,
      title,
      discountCode,
      discountPercentage: Number.isFinite(discountPercentage)
        ? Math.min(100, Math.max(1, Math.round(discountPercentage)))
        : 30,
      startAt,
      endAt
    }
  };
}

app.put('/api/site-settings', requireAdmin, (req, res) => {
  const updates = req.body;
  if (!updates || typeof updates !== 'object') {
    return res.status(400).json({ error: 'Invalid site settings' });
  }

  const store = readStore();
  let nextSaleCountdown = store.siteSettings?.saleCountdown || DEFAULT_SITE_SETTINGS.saleCountdown;
  if ('saleCountdown' in updates && updates.saleCountdown !== undefined) {
    const sanitized = sanitizeSaleCountdownUpdate(updates.saleCountdown, nextSaleCountdown);
    if (sanitized.error) {
      return res.status(400).json({ error: sanitized.error });
    }
    nextSaleCountdown = sanitized.value;
  }

  store.siteSettings = {
    ...store.siteSettings,
    ...updates,
    saleCountdown: nextSaleCountdown
  };
  writeStore(store);

  res.json({ success: true, siteSettings: store.siteSettings });
});

app.post('/api/site-settings', requireAdmin, (req, res) => {
  const updates = req.body;
  if (!updates || typeof updates !== 'object') {
    return res.status(400).json({ error: 'Invalid site settings' });
  }

  const store = readStore();
  let nextSaleCountdown = store.siteSettings?.saleCountdown || DEFAULT_SITE_SETTINGS.saleCountdown;
  if ('saleCountdown' in updates && updates.saleCountdown !== undefined) {
    const sanitized = sanitizeSaleCountdownUpdate(updates.saleCountdown, nextSaleCountdown);
    if (sanitized.error) {
      return res.status(400).json({ error: sanitized.error });
    }
    nextSaleCountdown = sanitized.value;
  }

  store.siteSettings = {
    ...store.siteSettings,
    ...updates,
    saleCountdown: nextSaleCountdown
  };
  writeStore(store);

  res.json({ success: true, siteSettings: store.siteSettings });
});

// 8. Orders
app.get('/api/orders', requireAdmin, (req, res) => {
  const store = readStore();
  res.json(store.orders);
});

app.post('/api/orders', (req, res) => {
  const newOrder = req.body;
  if (!newOrder || !newOrder.id) {
    return res.status(400).json({ error: 'Invalid order' });
  }

  const store = readStore();

  // Check if order already exists to prevent duplicates
  const existingIdx = store.orders.findIndex((o: any) => o.id === newOrder.id);
  if (existingIdx >= 0 && store.orders[existingIdx].emailSent) {
    newOrder.emailSent = true;
  }

  // If discountCode was applied, re-verify server-side (including sale schedule) to guarantee consistency
  if (newOrder.discountCode) {
    const subtotal = Number(newOrder.subtotal) || 0;
    const shippingFee = Number(newOrder.shippingFee) || 0;
    const giftCharges = Number(newOrder.giftCharges) || 0;
    const validation = validateDiscountAgainstStore({
      code: String(newOrder.discountCode),
      subtotal,
      discounts: store.discounts || DEFAULT_DISCOUNTS,
      saleCountdown: store.siteSettings?.saleCountdown
    });

    if (validation.valid && validation.percentage) {
      const expectedDiscount = validation.discountAmount || 0;
      newOrder.discountAmount = expectedDiscount;
      newOrder.discountPercent = validation.percentage;
      newOrder.discountCode = validation.code;
      newOrder.total = Math.max(0, subtotal - expectedDiscount) + shippingFee + giftCharges;
    } else {
      newOrder.discountAmount = 0;
      newOrder.discountPercent = undefined;
      newOrder.discountCode = undefined;
      newOrder.total = subtotal + shippingFee + giftCharges;
    }
  }

  if (existingIdx >= 0) {
    store.orders[existingIdx] = { ...store.orders[existingIdx], ...newOrder };
  } else {
    store.orders = [newOrder, ...store.orders];
  }

  // 1. MUST save order successfully FIRST
  writeStore(store);

  // 2. Send email notification in the background (does not block or fail customer order if email fails)
  if (!newOrder.emailSent) {
    sendNewOrderEmail(newOrder).then((result) => {
      if (result.success && !result.skipped) {
        // Mark order as emailSent and persist
        const currentStore = readStore();
        const oIdx = currentStore.orders.findIndex((o: any) => o.id === newOrder.id);
        if (oIdx >= 0) {
          currentStore.orders[oIdx].emailSent = true;
          currentStore.orders[oIdx].emailSentAt = new Date().toISOString();
          writeStore(currentStore);
        }
      }
    }).catch((err) => {
      console.error(`[SOFYRA Email] Failed to process email notification for order ${newOrder.id}:`, err);
    });
  }

  // 3. Return success response to client immediately
  res.json({ success: true, order: newOrder });
});

app.patch('/api/orders/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const updates = req.body;

  const store = readStore();
  const index = store.orders.findIndex(o => o.id === id);
  if (index === -1) {
    return res.status(404).json({ error: 'Order not found' });
  }

  store.orders[index] = { ...store.orders[index], ...updates };
  writeStore(store);

  res.json({ success: true, order: store.orders[index] });
});

// Soft-delete order (move to trash)
app.delete('/api/orders/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const store = readStore();
  const index = store.orders.findIndex((o: any) => o.id === id);
  if (index === -1) {
    return res.status(404).json({ error: 'Order not found' });
  }

  store.orders[index].isDeleted = true;
  store.orders[index].deletedAt = new Date().toISOString();
  writeStore(store);

  res.json({ success: true, message: 'Order moved to trash', order: store.orders[index] });
});

// Restore deleted order
app.post('/api/orders/:id/restore', requireAdmin, (req, res) => {
  const { id } = req.params;
  const store = readStore();
  const index = store.orders.findIndex((o: any) => o.id === id);
  if (index === -1) {
    return res.status(404).json({ error: 'Order not found' });
  }

  delete store.orders[index].isDeleted;
  delete store.orders[index].deletedAt;
  writeStore(store);

  res.json({ success: true, message: 'Order restored successfully', order: store.orders[index] });
});

// Permanently purge individual order (affects only this single order; preserves all other data)
app.delete('/api/orders/:id/permanent', requireAdmin, (req, res) => {
  const { id } = req.params;
  const store = readStore();
  const index = store.orders.findIndex((o: any) => o.id === id);
  if (index === -1) {
    return res.status(404).json({ error: 'Order not found' });
  }

  const removed = store.orders.splice(index, 1)[0];
  writeStore(store);

  res.json({ success: true, message: 'Order permanently deleted', id: removed.id });
});

// 9. Discount Codes
app.get('/api/discounts', (req, res) => {
  const store = readStore();
  res.json(store.discounts || DEFAULT_DISCOUNTS);
});

app.post('/api/discounts/validate', (req, res) => {
  const { code, subtotal } = req.body || {};
  if (!code || typeof code !== 'string') {
    return res.status(400).json({ valid: false, error: 'Please enter a discount code' });
  }

  const store = readStore();
  const validation = validateDiscountAgainstStore({
    code,
    subtotal: Number(subtotal) || 0,
    discounts: store.discounts || DEFAULT_DISCOUNTS,
    saleCountdown: store.siteSettings?.saleCountdown
  });

  return res.status(200).json(validation);
});

app.put('/api/discounts', requireAdmin, (req, res) => {
  const discounts = req.body;
  if (!Array.isArray(discounts)) {
    return res.status(400).json({ error: 'Expected an array of discount codes' });
  }

  const normalized = discounts
    .filter((d: any) => d && typeof d.code === 'string' && d.code.trim())
    .map((d: any) => {
      const isEnabled = d.enabled !== false && d.active !== false;
      return {
        ...d,
        id: d.id || `disc-${d.code.trim().toLowerCase().replace(/[^a-z0-9]/g, '')}-${Date.now()}`,
        code: d.code.trim().toUpperCase(),
        percentage: Math.min(100, Math.max(1, Number(d.percentage) || 10)),
        enabled: isEnabled,
        active: isEnabled
      };
    });

  const store = readStore();
  store.discounts = normalized;
  writeStore(store);

  res.json({ success: true, discounts: store.discounts });
});

app.post('/api/discounts', requireAdmin, (req, res) => {
  const newDisc = req.body;
  if (!newDisc || !newDisc.code) {
    return res.status(400).json({ error: 'Discount code is required' });
  }

  const store = readStore();
  const discounts = store.discounts || [...DEFAULT_DISCOUNTS];
  const id = newDisc.id || `disc-${Date.now()}`;
  const code = String(newDisc.code).trim().toUpperCase();
  const percentage = Math.min(100, Math.max(1, Number(newDisc.percentage) || 10));
  const enabled = newDisc.enabled !== false && newDisc.active !== false;

  const item = {
    id,
    code,
    percentage,
    enabled,
    active: enabled,
    description: newDisc.description || `${percentage}% off`,
    ...(newDisc.startsAt ? { startsAt: newDisc.startsAt } : {}),
    ...(newDisc.endsAt ? { endsAt: newDisc.endsAt } : {}),
    ...(newDisc.isSaleCountdown ? { isSaleCountdown: true } : {})
  };

  const existingIdx = discounts.findIndex((d: any) => d.id === id || d.code.toUpperCase() === code);
  if (existingIdx >= 0) {
    discounts[existingIdx] = { ...discounts[existingIdx], ...item };
  } else {
    discounts.push(item);
  }

  store.discounts = discounts;
  writeStore(store);

  res.json({ success: true, discount: item });
});

// 10. Reviews
app.get('/api/reviews', (req, res) => {
  const store = readStore();
  res.json(store.reviews);
});

app.put('/api/reviews', requireAdmin, (req, res) => {
  const reviews = req.body;
  if (!Array.isArray(reviews)) {
    return res.status(400).json({ error: 'Expected array of reviews' });
  }

  const store = readStore();
  store.reviews = reviews;
  writeStore(store);

  res.json({ success: true, reviews: store.reviews });
});

app.post('/api/reviews', (req, res) => {
  if (Array.isArray(req.body)) {
    const store = readStore();
    store.reviews = req.body;
    writeStore(store);
    return res.json({ success: true, reviews: store.reviews });
  }

  const review = req.body;
  if (!review || !review.customerName) {
    return res.status(400).json({ error: 'Customer name is required' });
  }

  const store = readStore();
  const newReview = {
    id: review.id || `rev-${Date.now()}`,
    customerName: review.customerName,
    customerCity: review.customerCity || '',
    rating: Number(review.rating) || 5,
    title: review.title || '',
    comment: review.comment || '',
    productName: review.productName || '',
    productId: review.productId || '',
    verified: Boolean(review.verified),
    userImage: review.userImage || review.image || '',
    published: review.published !== false,
    order: typeof review.order === 'number' ? review.order : store.reviews.length + 1,
    date: review.date || new Date().toISOString().split('T')[0]
  };

  store.reviews = [newReview, ...store.reviews];
  writeStore(store);

  res.json({ success: true, review: newReview });
});

app.put('/api/reviews/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const updates = req.body;
  const store = readStore();
  const index = store.reviews.findIndex(r => r.id === id);
  if (index === -1) {
    return res.status(404).json({ error: 'Review not found' });
  }

  store.reviews[index] = { ...store.reviews[index], ...updates };
  writeStore(store);

  res.json({ success: true, review: store.reviews[index] });
});

app.delete('/api/reviews/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const store = readStore();
  store.reviews = store.reviews.filter(r => r.id !== id);
  writeStore(store);

  res.json({ success: true });
});

// 6. Admin Authentication Endpoints
app.get('/api/auth/status', (req, res) => {
  const admin = readAdmin();
  res.json({
    hasAdmin: Boolean(admin && admin.email && admin.passwordHash),
    email: admin ? admin.email : null
  });
});

app.post('/api/auth/register', (req, res) => {
  const existingAdmin = readAdmin();
  const { email, password, securityPin } = req.body;
  const cleanEmail = (email || '').trim().toLowerCase();

  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  if (!cleanEmail || !emailRegex.test(cleanEmail)) {
    return res.status(400).json({ error: 'Please enter a valid email address (e.g. example@gmail.com).' });
  }
  if (!password || password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
  }

  if (existingAdmin) {
    // If this is the same admin re-authenticating, issue a fresh session token
    if (existingAdmin.email.toLowerCase() === cleanEmail) {
      const calculatedHash = hashSecret(password, existingAdmin.salt);
      if (calculatedHash === existingAdmin.passwordHash) {
        const token = generateToken();
        const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
        activeSessions[token] = {
          token,
          email: cleanEmail,
          role: 'admin',
          createdAt: Date.now(),
          expiresAt
        };
        saveSessions();

        return res.json({
          success: true,
          token,
          user: {
            id: existingAdmin.id,
            email: existingAdmin.email,
            role: 'admin'
          }
        });
      }
    }
    return res.status(400).json({ error: 'An administrator account has already been registered. Public registration is locked.' });
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashSecret(password, salt);

  let pinHash: string | undefined;
  let pinSalt: string | undefined;
  if (securityPin && typeof securityPin === 'string' && securityPin.trim().length >= 4) {
    pinSalt = crypto.randomBytes(16).toString('hex');
    pinHash = hashSecret(securityPin.trim(), pinSalt);
  }

  const newAdmin: AdminAccount = {
    id: 'admin-' + Date.now(),
    email: cleanEmail,
    passwordHash,
    salt,
    pinHash,
    pinSalt,
    role: 'admin',
    createdAt: new Date().toISOString()
  };

  writeAdmin(newAdmin);

  // Generate persistent 7-day session token
  const token = generateToken();
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  activeSessions[token] = {
    token,
    email: cleanEmail,
    role: 'admin',
    createdAt: Date.now(),
    expiresAt
  };
  saveSessions();

  res.json({
    success: true,
    token,
    user: {
      id: newAdmin.id,
      email: newAdmin.email,
      role: 'admin'
    }
  });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  const cleanEmail = (email || '').trim().toLowerCase();

  const admin = readAdmin();
  if (!admin) {
    return res.status(400).json({ error: 'No administrator registered yet. Please create an account.' });
  }

  if (admin.email.toLowerCase() !== cleanEmail) {
    return res.status(401).json({ error: 'Incorrect email or password.' });
  }

  const calculatedHash = hashSecret(password, admin.salt);
  if (calculatedHash !== admin.passwordHash) {
    return res.status(401).json({ error: 'Incorrect email or password.' });
  }

  // Update last login
  admin.lastLogin = new Date().toISOString();
  writeAdmin(admin);

  // Create 7-day session token
  const token = generateToken();
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  activeSessions[token] = {
    token,
    email: admin.email,
    role: 'admin',
    createdAt: Date.now(),
    expiresAt
  };
  saveSessions();

  res.json({
    success: true,
    token,
    user: {
      id: admin.id,
      email: admin.email,
      role: 'admin'
    }
  });
});

app.get('/api/auth/session', (req, res) => {
  const session = getSessionFromReq(req);
  if (!session) {
    return res.json({ authenticated: false, user: null });
  }

  res.json({
    authenticated: true,
    user: {
      email: session.email,
      role: session.role
    }
  });
});

app.post('/api/auth/logout', (req, res) => {
  const authHeader = req.headers.authorization;
  let token: string | undefined;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (req.headers['x-admin-token']) {
    token = String(req.headers['x-admin-token']).trim();
  }

  if (token && activeSessions[token]) {
    delete activeSessions[token];
    saveSessions();
  }

  res.json({ success: true });
});

app.post('/api/auth/reset-password', (req, res) => {
  const { email, securityPin, newPassword } = req.body;
  const admin = readAdmin();

  if (!admin) {
    return res.status(400).json({ error: 'No admin registered.' });
  }

  if (admin.email.toLowerCase() !== (email || '').trim().toLowerCase()) {
    return res.status(400).json({ error: 'Email does not match registered admin.' });
  }

  if (!admin.pinHash || !admin.pinSalt) {
    return res.status(400).json({ error: 'No recovery PIN was configured for this admin account.' });
  }

  const calculatedPinHash = hashSecret(securityPin, admin.pinSalt);
  if (calculatedPinHash !== admin.pinHash) {
    return res.status(401).json({ error: 'Invalid security PIN.' });
  }

  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  const newSalt = crypto.randomBytes(16).toString('hex');
  admin.salt = newSalt;
  admin.passwordHash = hashSecret(newPassword, newSalt);
  writeAdmin(admin);

  res.json({ success: true, message: 'Password reset successfully' });
});

// ---------------------------------------------------------------------------
// VITE DEV SERVER / PRODUCTION STATIC SERVING
// ---------------------------------------------------------------------------
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    app.use((req, res, next) => {
      if (
        req.method === 'GET' &&
        !req.path.startsWith('/api/') &&
        !req.path.startsWith('/uploads/') &&
        !req.path.startsWith('/node_modules/.vite/deps/')
      ) {
        delete req.headers['if-none-match'];
        delete req.headers['if-modified-since'];
        const origSetHeader = res.setHeader.bind(res);
        res.setHeader = ((name: string, value: number | string | readonly string[]) => {
          if (name.toLowerCase() === 'cache-control') {
            return origSetHeader(name, 'no-store, no-cache, must-revalidate');
          }
          if (name.toLowerCase() === 'etag') {
            return res;
          }
          return origSetHeader(name, value);
        }) as typeof res.setHeader;
        origSetHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        origSetHeader('Pragma', 'no-cache');
        origSetHeader('Expires', '0');
      }
      next();
    });

    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`SOFYRA Full-Stack Server running at http://0.0.0.0:${PORT}`);
    setImmediate(() => {
      optimizeExistingLegacyVideos().catch(() => {});
    });
  });

  server.requestTimeout = 600000;
  server.headersTimeout = 70000;
  server.keepAliveTimeout = 65000;

  server.on('error', (err) => {
    console.error('SOFYRA Server encountered an error:', err);
  });
}

startServer().catch((err) => {
  console.error('Fatal error starting SOFYRA server:', err);
  process.exit(1);
});

