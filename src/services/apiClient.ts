import { HomepageContent, Product, Order, CustomerReview, DiscountCode } from '../types';

const ADMIN_TOKEN_KEY = 'sofyra_admin_session_token';

function getAuthHeader(): Record<string, string> {
  const token = localStorage.getItem(ADMIN_TOKEN_KEY);
  if (token) {
    return {
      'Authorization': `Bearer ${token}`,
      'x-admin-token': token
    };
  }
  return {};
}

export const apiClient = {
  getToken(): string | null {
    return localStorage.getItem(ADMIN_TOKEN_KEY);
  },

  setToken(token: string) {
    localStorage.setItem(ADMIN_TOKEN_KEY, token);
  },

  clearToken() {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
  },

  // 1. Permanent Image Upload directly to existing server (/uploads/...)
  async uploadImage(base64OrDataUrlOrBlob: string | Blob, filename?: string): Promise<{ success: boolean; url?: string; error?: string }> {
    try {
      let imageString: string;
      if (typeof base64OrDataUrlOrBlob !== 'string') {
        imageString = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () => reject(new Error('Failed to convert image blob for upload'));
          reader.readAsDataURL(base64OrDataUrlOrBlob);
        });
      } else {
        imageString = base64OrDataUrlOrBlob;
      }

      if (!imageString || !imageString.trim()) {
        return { success: false, error: 'No image data was provided for upload' };
      }

      const res = await fetch('/api/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify({
          image: imageString,
          filename: filename || 'image.jpg'
        })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        const detailedError = errData.error || errData.message || (res.status === 401 ? 'Administrator authentication required' : `Server error (HTTP ${res.status})`);
        return { success: false, error: detailedError };
      }

      const data = await res.json();
      return { success: true, url: data.url };
    } catch (e: any) {
      console.error('API uploadImage network error:', e);
      return { success: false, error: e.message || 'Network error during image upload' };
    }
  },

  // 1b. Permanent Video Upload via binary stream (supports MP4, MOV, M4V, WebM with upload & optimization progress)
  async uploadVideo(
    file: File | Blob,
    filename?: string,
    onProgress?: (percent: number, stage?: 'uploading' | 'processing') => void
  ): Promise<{ success: boolean; url?: string; posterUrl?: string; error?: string }> {
    try {
      const inferVideoContentType = (name: string, blobType: string): string => {
        const lowerName = name.toLowerCase();
        if (lowerName.endsWith('.mov') || blobType === 'video/quicktime') return 'video/quicktime';
        if (lowerName.endsWith('.m4v') || blobType === 'video/x-m4v' || blobType === 'video/m4v') return 'video/x-m4v';
        if (lowerName.endsWith('.webm') || blobType === 'video/webm') return 'video/webm';
        if (lowerName.endsWith('.3gp') || blobType === 'video/3gpp') return 'video/3gpp';
        if (lowerName.endsWith('.mp4') || blobType === 'video/mp4') return 'video/mp4';
        if (blobType && blobType.startsWith('video/')) return blobType;
        return 'application/octet-stream';
      };

      const rawBlobType = (file.type || '').split(';')[0].trim().toLowerCase();
      let targetName = filename || (file instanceof File && file.name ? file.name : '');
      if (!targetName) {
        if (rawBlobType === 'video/quicktime') targetName = 'product-video.mov';
        else if (rawBlobType === 'video/webm') targetName = 'product-video.webm';
        else if (rawBlobType === 'video/x-m4v' || rawBlobType === 'video/m4v') targetName = 'product-video.m4v';
        else if (rawBlobType === 'video/3gpp') targetName = 'product-video.3gp';
        else targetName = 'product-video.mp4';
      } else if (!/\.[a-z0-9]+$/i.test(targetName)) {
        if (rawBlobType === 'video/quicktime') targetName += '.mov';
        else if (rawBlobType === 'video/webm') targetName += '.webm';
        else if (rawBlobType === 'video/x-m4v' || rawBlobType === 'video/m4v') targetName += '.m4v';
        else if (rawBlobType === 'video/3gpp') targetName += '.3gp';
        else targetName += '.mp4';
      }

      const contentType = inferVideoContentType(targetName, rawBlobType);

      return await new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/upload', true);
        xhr.timeout = 600000;

        const authHeaders = getAuthHeader();
        Object.entries(authHeaders).forEach(([k, v]) => {
          xhr.setRequestHeader(k, v);
        });
        xhr.setRequestHeader('Content-Type', contentType);
        xhr.setRequestHeader('x-file-name', encodeURIComponent(targetName));

        if (xhr.upload && onProgress) {
          xhr.upload.onprogress = (event) => {
            if (event.lengthComputable && event.total > 0) {
              const pct = Math.min(99, Math.round((event.loaded / event.total) * 100));
              onProgress(pct, 'uploading');
            }
          };
          xhr.upload.onload = () => {
            onProgress(100, 'processing');
          };
        }

        xhr.onload = () => {
          try {
            const data = JSON.parse(xhr.responseText || '{}');
            if (xhr.status >= 200 && xhr.status < 300 && data.url) {
              resolve({ success: true, url: data.url, posterUrl: data.posterUrl });
            } else {
              const errMsg =
                data.error ||
                data.message ||
                (xhr.status === 401
                  ? 'Administrator authentication required'
                  : xhr.status === 413
                  ? 'Video exceeds the maximum server upload limit.'
                  : `Server error (HTTP ${xhr.status})`);
              resolve({ success: false, error: errMsg });
            }
          } catch {
            resolve({ success: false, error: `Upload failed (HTTP ${xhr.status})` });
          }
        };

        xhr.onerror = () => {
          resolve({ success: false, error: 'Network error during video upload. Please check your connection and try again.' });
        };

        xhr.ontimeout = () => {
          resolve({ success: false, error: 'Video upload timed out. Please check your connection and try again.' });
        };

        xhr.send(file);
      });
    } catch (e: any) {
      console.error('API uploadVideo error:', e);
      return { success: false, error: e.message || 'Network error during video upload' };
    }
  },

  async uploadVideoPoster(videoUrl: string, posterDataUrl: string): Promise<{ success: boolean; posterUrl?: string }> {
    try {
      const res = await fetch('/api/upload-poster', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify({ videoUrl, image: posterDataUrl })
      });
      if (!res.ok) return { success: false };
      const data = await res.json();
      return { success: true, posterUrl: data.posterUrl };
    } catch {
      return { success: false };
    }
  },

  // 2. Homepage Content
  async getHomepage(): Promise<HomepageContent | null> {
    try {
      const res = await fetch('/api/homepage');
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      console.error('API getHomepage error:', e);
      return null;
    }
  },

  async saveHomepage(content: HomepageContent): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch('/api/homepage', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(content)
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        return { success: false, error: errData.error || 'Failed to save homepage' };
      }
      return { success: true };
    } catch (e: any) {
      console.error('API saveHomepage error:', e);
      return { success: false, error: e.message || 'Network error saving homepage' };
    }
  },

  // 3. Products
  async getProducts(): Promise<Product[] | null> {
    try {
      const res = await fetch('/api/products');
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      console.error('API getProducts error:', e);
      return null;
    }
  },

  async saveProducts(products: Product[]): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch('/api/products', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(products)
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        return { success: false, error: errData.error || 'Failed to save products' };
      }
      return { success: true };
    } catch (e: any) {
      console.error('API saveProducts error:', e);
      return { success: false, error: e.message };
    }
  },

  async saveProduct(product: Product): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch('/api/products', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(product)
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        return { success: false, error: errData.error || 'Failed to save product' };
      }
      return { success: true };
    } catch (e: any) {
      console.error('API saveProduct error:', e);
      return { success: false, error: e.message };
    }
  },

  async patchProduct(id: string, updates: Partial<Product>): Promise<{ success: boolean; error?: string; product?: Product }> {
    try {
      const res = await fetch(`/api/products/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(updates)
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        return { success: false, error: errData.error || 'Failed to update product' };
      }
      const data = await res.json();
      return { success: true, product: data.product };
    } catch (e: any) {
      console.error('API patchProduct error:', e);
      return { success: false, error: e.message };
    }
  },

  async deleteProduct(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`/api/products/${id}`, {
        method: 'DELETE',
        headers: getAuthHeader()
      });
      return { success: res.ok };
    } catch (e: any) {
      console.error('API deleteProduct error:', e);
      return { success: false, error: e.message };
    }
  },

  // 4. Orders
  async getOrders(): Promise<Order[] | null> {
    try {
      const res = await fetch('/api/orders', {
        headers: getAuthHeader()
      });
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      console.error('API getOrders error:', e);
      return null;
    }
  },

  async saveOrder(order: Order): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(order)
      });
      return { success: res.ok };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  async updateOrderStatus(id: string, status: string): Promise<{ success: boolean }> {
    try {
      const res = await fetch(`/api/orders/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify({ status })
      });
      return { success: res.ok };
    } catch {
      return { success: false };
    }
  },

  async deleteOrder(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: getAuthHeader()
      });
      return { success: res.ok };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  async restoreOrder(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(id)}/restore`, {
        method: 'POST',
        headers: getAuthHeader()
      });
      return { success: res.ok };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  async permanentlyDeleteOrder(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(id)}/permanent`, {
        method: 'DELETE',
        headers: getAuthHeader()
      });
      return { success: res.ok };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  // 5. Reviews
  async getReviews(): Promise<CustomerReview[] | null> {
    try {
      const res = await fetch('/api/reviews');
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  },

  async saveReviews(reviews: CustomerReview[]): Promise<{ success: boolean; reviews?: CustomerReview[] }> {
    try {
      const res = await fetch('/api/reviews', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(reviews)
      });
      const data = await res.json();
      return { success: res.ok, reviews: data.reviews };
    } catch {
      return { success: false };
    }
  },

  async addReview(review: CustomerReview): Promise<{ success: boolean; review?: CustomerReview }> {
    try {
      const res = await fetch('/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(review)
      });
      const data = await res.json();
      return { success: res.ok, review: data.review };
    } catch {
      return { success: false };
    }
  },

  async updateReview(id: string, updates: Partial<CustomerReview>): Promise<{ success: boolean; review?: CustomerReview }> {
    try {
      const res = await fetch(`/api/reviews/${id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(updates)
      });
      const data = await res.json();
      return { success: res.ok, review: data.review };
    } catch {
      return { success: false };
    }
  },

  async deleteReview(id: string): Promise<{ success: boolean }> {
    try {
      const res = await fetch(`/api/reviews/${id}`, {
        method: 'DELETE',
        headers: getAuthHeader()
      });
      return { success: res.ok };
    } catch {
      return { success: false };
    }
  },

  // 6. Categories & Subcategories
  async getCategories(): Promise<import('../types').CategoryHierarchyItem[] | null> {
    try {
      const res = await fetch('/api/categories');
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      console.error('API getCategories error:', e);
      return null;
    }
  },

  async saveCategories(categories: import('../types').CategoryHierarchyItem[]): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(categories)
      });
      return { success: res.ok };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  async saveCategory(category: import('../types').CategoryHierarchyItem): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(category)
      });
      return { success: res.ok };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  async deleteCategory(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`/api/categories/${id}`, {
        method: 'DELETE',
        headers: getAuthHeader()
      });
      return { success: res.ok };
    } catch (e: any) {
      console.error('API deleteCategory error:', e);
      return { success: false, error: e.message };
    }
  },

  // 7. Worn By You Customer Gallery
  async getWornByYou(): Promise<import('../types').WornByYouItem[] | null> {
    try {
      const res = await fetch('/api/worn-by-you');
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      console.error('API getWornByYou error:', e);
      return null;
    }
  },

  async saveWornByYou(items: import('../types').WornByYouItem[]): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch('/api/worn-by-you', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(items)
      });
      return { success: res.ok };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  async addWornByYouItem(item: import('../types').WornByYouItem): Promise<{ success: boolean; item?: import('../types').WornByYouItem }> {
    try {
      const res = await fetch('/api/worn-by-you', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(item)
      });
      const data = await res.json();
      return { success: res.ok, item: data.item };
    } catch (e) {
      return { success: false };
    }
  },

  async deleteWornByYouItem(id: string): Promise<{ success: boolean }> {
    try {
      const res = await fetch(`/api/worn-by-you/${id}`, {
        method: 'DELETE',
        headers: getAuthHeader()
      });
      return { success: res.ok };
    } catch {
      return { success: false };
    }
  },

  // 8. Contact Information
  async getContactInfo(): Promise<import('../types').ContactInfo | null> {
    try {
      const res = await fetch('/api/contact-info');
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      console.error('API getContactInfo error:', e);
      return null;
    }
  },

  async saveContactInfo(info: import('../types').ContactInfo): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch('/api/contact-info', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(info)
      });
      return { success: res.ok };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  // 9. Site Settings (Accordions, Money Back Guarantee, Benefits)
  async getSiteSettings(): Promise<import('../types').SiteSettings | null> {
    try {
      const res = await fetch('/api/site-settings');
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      console.error('API getSiteSettings error:', e);
      return null;
    }
  },

  async saveSiteSettings(settings: import('../types').SiteSettings): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch('/api/site-settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(settings)
      });
      return { success: res.ok };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  // 6. Admin Authentication
  async getAuthStatus(): Promise<{ hasAdmin: boolean; email: string | null }> {
    try {
      const res = await fetch('/api/auth/status');
      if (!res.ok) return { hasAdmin: false, email: null };
      const text = await res.text();
      if (!text) return { hasAdmin: false, email: null };
      try {
        return JSON.parse(text);
      } catch {
        return { hasAdmin: false, email: null };
      }
    } catch {
      return { hasAdmin: false, email: null };
    }
  },

  async registerAdmin(email: string, password: string, securityPin?: string): Promise<{ success: boolean; error?: string; user?: any }> {
    try {
      const cleanEmail = (email || '').trim().toLowerCase();
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          password,
          securityPin: securityPin && securityPin.trim() ? securityPin.trim() : undefined
        })
      });

      let data: any = {};
      const text = await res.text();
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = { error: res.ok ? 'Unexpected response from server' : `Server responded with status ${res.status}` };
        }
      }

      if (res.ok && data.token) {
        this.setToken(data.token);
        return { success: true, user: data.user };
      }
      return { success: false, error: data.error || 'Failed to register administrator' };
    } catch (e: any) {
      const msg = e?.message || '';
      if (msg.includes('pattern') || msg.includes('did not match')) {
        return { success: false, error: 'Invalid format. Please check your email and password.' };
      }
      return { success: false, error: msg || 'Registration request failed' };
    }
  },

  async loginAdmin(email: string, password: string): Promise<{ success: boolean; error?: string; user?: any }> {
    try {
      const cleanEmail = (email || '').trim().toLowerCase();
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password })
      });

      let data: any = {};
      const text = await res.text();
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = { error: 'Invalid server response' };
        }
      }

      if (res.ok && data.token) {
        this.setToken(data.token);
        return { success: true, user: data.user };
      }
      return { success: false, error: data.error || 'Invalid credentials' };
    } catch (e: any) {
      const msg = e?.message || '';
      if (msg.includes('pattern') || msg.includes('did not match')) {
        return { success: false, error: 'Invalid credentials or format.' };
      }
      return { success: false, error: msg || 'Login request failed' };
    }
  },

  async checkSession(): Promise<{ authenticated: boolean; user?: any }> {
    const token = this.getToken();
    if (!token) {
      return { authenticated: false };
    }

    try {
      const res = await fetch('/api/auth/session', {
        headers: getAuthHeader()
      });
      if (!res.ok) {
        this.clearToken();
        return { authenticated: false };
      }
      const text = await res.text();
      if (!text) return { authenticated: false };
      const data = JSON.parse(text);
      if (!data.authenticated) {
        this.clearToken();
      }
      return data;
    } catch {
      // In case of transient offline, don't immediately clear token
      return { authenticated: true, user: { role: 'admin' } };
    }
  },

  async logoutAdmin(): Promise<void> {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: getAuthHeader()
      });
    } catch {
      // ignore
    } finally {
      this.clearToken();
    }
  },

  async resetPasswordWithPin(email: string, securityPin: string, newPassword: string): Promise<{ success: boolean; error?: string }> {
    try {
      const cleanEmail = (email || '').trim().toLowerCase();
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, securityPin: securityPin.trim(), newPassword })
      });
      const text = await res.text();
      let data: any = {};
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = {};
        }
      }
      return { success: res.ok, error: data.error };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  // Discounts
  async getDiscounts(): Promise<DiscountCode[] | null> {
    try {
      const res = await fetch('/api/discounts');
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      console.error('API getDiscounts error:', e);
      return null;
    }
  },

  async validateDiscount(code: string, subtotal: number): Promise<{ valid: boolean; code?: string; percentage?: number; discountAmount?: number; error?: string }> {
    try {
      const res = await fetch('/api/discounts/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, subtotal })
      });
      return await res.json();
    } catch (e: any) {
      return { valid: false, error: 'Could not validate discount code. Please try again.' };
    }
  },

  async saveDiscounts(discounts: DiscountCode[]): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch('/api/discounts', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader()
        },
        body: JSON.stringify(discounts)
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        return { success: false, error: errData.error || 'Failed to save discounts' };
      }
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message || 'Network error' };
    }
  }
};
