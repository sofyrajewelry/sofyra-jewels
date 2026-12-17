import React, { useRef, useState } from 'react';
import { Upload, Trash2, ArrowLeft, ArrowRight, Star, Link as LinkIcon, AlertCircle, RefreshCw, Check, Video, Film } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { isVideoUrl, getPrimaryProductImage, isSafeMediaUrl, getVideoPosterUrl } from '../../utils/media';

interface ProductGalleryManagerProps {
  images: string[];
  onChange: (newImages: string[]) => void;
  productName?: string;
  onUploadingChange?: (uploading: boolean) => void;
}

const MAX_VIDEO_SIZE_BYTES = 1024 * 1024 * 1024; // 1GB streaming support (never reject longer clips)
const SUPPORTED_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/x-m4v',
  'video/m4v',
  'video/webm',
  'video/3gpp'
]);
const SUPPORTED_VIDEO_EXT_REGEX = /\.(mp4|mov|m4v|webm|3gp)$/i;

export const ProductGalleryManager: React.FC<ProductGalleryManagerProps> = ({
  images,
  onChange,
  productName,
  onUploadingChange
}) => {
  const multiFileInputRef = useRef<HTMLInputElement>(null);
  const videoFileInputRef = useRef<HTMLInputElement>(null);
  const singleReplaceRef = useRef<HTMLInputElement>(null);
  const primaryUploadRef = useRef<HTMLInputElement>(null);

  const [replaceIndex, setReplaceIndex] = useState<number | null>(null);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [manualUrl, setManualUrl] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    current: number;
    total: number;
    filename?: string;
    percent?: number;
    stage?: 'uploading' | 'processing';
  } | null>(null);
  const [uploadFeedback, setUploadFeedback] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const showNotification = (msg: string) => {
    setUploadFeedback(msg);
    setTimeout(() => setUploadFeedback(null), 4000);
  };

  const isVideoFile = (file: File): boolean => {
    const lowerName = (file.name || '').toLowerCase();
    const mime = (file.type || '').split(';')[0].trim().toLowerCase();
    return mime.startsWith('video/') || /\.(mp4|m4v|webm|mov|avi|mkv|wmv|flv|3gp|ts)$/i.test(lowerName);
  };

  const isSupportedVideoFile = (file: File): boolean => {
    const lowerName = (file.name || '').toLowerCase();
    const mime = (file.type || '').split(';')[0].trim().toLowerCase();
    if (SUPPORTED_VIDEO_EXT_REGEX.test(lowerName)) return true;
    if (SUPPORTED_VIDEO_MIME_TYPES.has(mime)) return true;
    // Some iOS Photos selections omit the file extension when providing video/*
    if ((!lowerName || !lowerName.includes('.')) && mime.startsWith('video/')) return true;
    return false;
  };

  // High-performance client-side image compression: native canvas.toBlob for fast uploads
  const compressImageToBlob = (file: File): Promise<Blob> => {
    return new Promise((resolve, reject) => {
      if (!file.type.startsWith('image/')) {
        reject(new Error(`"${file.name}" is not a valid image or supported video file (MP4, MOV, M4V, WebM).`));
        return;
      }

      // If already a small, optimized web image (< 350KB), skip canvas re-compression
      if (file.size < 350 * 1024 && (file.type === 'image/jpeg' || file.type === 'image/webp' || file.type === 'image/png')) {
        resolve(file);
        return;
      }

      const img = new Image();
      const objectUrl = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        const MAX_DIM = 1400;
        let width = img.width;
        let height = img.height;
        if (width > height) {
          if (width > MAX_DIM) {
            height = Math.round((height * MAX_DIM) / width);
            width = MAX_DIM;
          }
        } else {
          if (height > MAX_DIM) {
            width = Math.round((width * MAX_DIM) / height);
            height = MAX_DIM;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob(
            (blob) => {
              if (blob) {
                resolve(blob);
              } else {
                resolve(file);
              }
            },
            'image/jpeg',
            0.85
          );
        } else {
          resolve(file);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error(`Failed to process image data for "${file.name}".`));
      };
      img.src = objectUrl;
    });
  };

  const extractPosterDataUrlFromVideo = (file: File): Promise<string | null> => {
    return new Promise((resolve) => {
      const objectUrl = URL.createObjectURL(file);
      const vid = document.createElement('video');
      let finished = false;
      const cleanup = () => {
        if (finished) return;
        finished = true;
        URL.revokeObjectURL(objectUrl);
        vid.removeAttribute('src');
        vid.load();
      };
      const timer = window.setTimeout(() => {
        cleanup();
        resolve(null);
      }, 4000);

      vid.muted = true;
      vid.playsInline = true;
      vid.preload = 'auto';

      const captureFrame = () => {
        window.clearTimeout(timer);
        try {
          if (vid.videoWidth > 0 && vid.videoHeight > 0) {
            const maxW = 900;
            const scale = vid.videoWidth > maxW ? maxW / vid.videoWidth : 1;
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(2, Math.round(vid.videoWidth * scale));
            canvas.height = Math.max(2, Math.round(vid.videoHeight * scale));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
              const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
              cleanup();
              resolve(dataUrl.startsWith('data:image/jpeg') ? dataUrl : null);
              return;
            }
          }
        } catch {}
        cleanup();
        resolve(null);
      };

      vid.onloadeddata = () => {
        if (vid.duration && vid.duration > 0.2) {
          vid.currentTime = 0.15;
        } else {
          captureFrame();
        }
      };
      vid.onseeked = captureFrame;
      vid.onerror = () => {
        window.clearTimeout(timer);
        cleanup();
        resolve(null);
      };
      vid.src = objectUrl;
    });
  };

  // Upload image or video (MP4, MOV, M4V, WebM) file to server and retrieve permanent persistent URL
  const processAndUploadFile = async (
    file: File,
    onVideoProgress?: (percent: number, stage?: 'uploading' | 'processing') => void
  ): Promise<{ url: string; type: 'image' | 'video' }> => {
    if (isVideoFile(file)) {
      if (!isSupportedVideoFile(file)) {
        throw new Error(`"${file.name}" is not a supported video format. Please upload MP4, MOV, M4V, or WebM videos.`);
      }
      if (file.size === 0) {
        throw new Error(`"${file.name}" appears to be empty (0 bytes). If it is stored in iCloud, please download it first and try again.`);
      }
      if (file.size > MAX_VIDEO_SIZE_BYTES) {
        throw new Error(`"${file.name}" exceeds the 1GB maximum video upload limit.`);
      }

      const uploadRes = await apiClient.uploadVideo(file, file.name, onVideoProgress);
      if (uploadRes.success && uploadRes.url) {
        if (!uploadRes.posterUrl) {
          const posterDataUrl = await extractPosterDataUrlFromVideo(file);
          if (posterDataUrl) {
            await apiClient.uploadVideoPoster(uploadRes.url, posterDataUrl);
          }
        }
        return { url: uploadRes.url, type: 'video' };
      }
      throw new Error(uploadRes.error || `Video upload failed for ${file.name}`);
    }

    const compressedBlob = await compressImageToBlob(file);
    const uploadRes = await apiClient.uploadImage(compressedBlob, file.name);

    if (uploadRes.success && uploadRes.url) {
      return { url: uploadRes.url, type: 'image' };
    }

    throw new Error(uploadRes.error || `Upload failed for ${file.name}`);
  };

  // Handle multi-file selection (photos and/or MP4, MOV, M4V, WebM videos)
  const handleFilesUpload = async (fileList: File[], resetInput?: () => void) => {
    if (fileList.length === 0) return;

    setIsUploading(true);
    onUploadingChange?.(true);
    setUploadError(null);
    setUploadProgress({ current: 0, total: fileList.length, filename: fileList.length === 1 ? fileList[0].name : undefined });

    try {
      let completedCount = 0;

      const uploadPromises = fileList.map(async (file) => {
        try {
          const uploaded = await processAndUploadFile(file, (percent, stage) => {
            if (fileList.length === 1) {
              setUploadProgress({ current: 0, total: 1, filename: file.name, percent, stage });
            }
          });
          completedCount++;
          setUploadProgress({ current: completedCount, total: fileList.length });
          return { success: true, url: uploaded.url, type: uploaded.type, name: file.name };
        } catch (err: any) {
          completedCount++;
          setUploadProgress({ current: completedCount, total: fileList.length });
          return {
            success: false,
            error: err.message || `Failed to upload "${file.name}"`,
            name: file.name
          };
        }
      });

      const results = await Promise.all(uploadPromises);

      const successful = results.filter((r) => r.success && r.url);
      const successfulUrls = successful.map((r) => r.url as string);
      const uploadedPhotoCount = successful.filter((r) => r.type === 'image').length;
      const uploadedVideoCount = successful.filter((r) => r.type === 'video').length;

      const errors = results
        .filter((r) => !r.success && r.error)
        .map((r) => r.error as string);

      if (successfulUrls.length > 0) {
        onChange([...images, ...successfulUrls]);
        if (uploadedPhotoCount > 0 && uploadedVideoCount > 0) {
          showNotification(`Added ${uploadedPhotoCount} photo(s) and ${uploadedVideoCount} video(s). Click Save Product to keep changes.`);
        } else if (uploadedVideoCount > 0) {
          showNotification(`Uploaded ${uploadedVideoCount} product video(s). Preview ready below—save product to keep changes.`);
        } else {
          showNotification(`Saved ${uploadedPhotoCount} photo(s) to permanent product storage.`);
        }
      }

      if (errors.length > 0) {
        setUploadError(errors.join('. '));
      }
    } catch (err: any) {
      setUploadError(err.message || 'Failed to process selected media.');
    } finally {
      setIsUploading(false);
      onUploadingChange?.(false);
      setUploadProgress(null);
      resetInput?.();
    }
  };

  const handleMultiFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    await handleFilesUpload(Array.from(files), () => {
      if (multiFileInputRef.current) multiFileInputRef.current.value = '';
    });
  };

  const handleVideoFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    await handleFilesUpload(Array.from(files), () => {
      if (videoFileInputRef.current) videoFileInputRef.current.value = '';
    });
  };

  // Upload directly as the primary image
  const handlePrimaryUploadSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    onUploadingChange?.(true);
    setUploadError(null);
    setUploadProgress({ current: 0, total: 1, filename: file.name });
    try {
      const uploaded = await processAndUploadFile(file);
      onChange([uploaded.url, ...images]);
      showNotification('New photo uploaded to permanent storage and set as PRIMARY MAIN IMAGE.');
    } catch (err: any) {
      setUploadError(err.message || 'Failed to upload primary image.');
    } finally {
      setIsUploading(false);
      onUploadingChange?.(false);
      setUploadProgress(null);
      if (primaryUploadRef.current) {
        primaryUploadRef.current.value = '';
      }
    }
  };

  // Replace single photo or video at index
  const handleReplaceFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || replaceIndex === null) return;

    setIsUploading(true);
    onUploadingChange?.(true);
    setUploadError(null);
    setUploadProgress({ current: 0, total: 1, filename: file.name });
    try {
      const uploaded = await processAndUploadFile(file, (percent, stage) => {
        setUploadProgress({ current: 0, total: 1, filename: file.name, percent, stage });
      });
      const updated = [...images];
      updated[replaceIndex] = uploaded.url;
      onChange(updated);
      if (uploaded.type === 'video') {
        showNotification(`Gallery item #${replaceIndex + 1} replaced with product video.`);
      } else {
        showNotification(
          replaceIndex === 0
            ? 'Primary image replaced and permanently saved. BEST SELLERS will display this new photo.'
            : `Gallery item #${replaceIndex + 1} permanently updated.`
        );
      }
    } catch (err: any) {
      setUploadError(err.message || 'Failed to replace media.');
    } finally {
      setIsUploading(false);
      onUploadingChange?.(false);
      setUploadProgress(null);
      setReplaceIndex(null);
      if (singleReplaceRef.current) {
        singleReplaceRef.current.value = '';
      }
    }
  };

  const handleAddManualUrl = () => {
    const url = manualUrl.trim();
    if (!url) return;
    if (!isSafeMediaUrl(url)) {
      setUploadError('Please enter a valid http(s) URL or /uploads/ path.');
      return;
    }
    onChange([...images, url]);
    setManualUrl('');
    setShowUrlInput(false);
    showNotification(isVideoUrl(url) ? 'Video URL added to gallery.' : 'Image URL added to gallery.');
  };

  const handleRemoveImage = (indexToRemove: number) => {
    const isRemovingVideo = isVideoUrl(images[indexToRemove]);
    if (images.length === 1) {
      if (!window.confirm('Removing the last item will leave this product without gallery media. Continue?')) {
        return;
      }
    }
    const updated = images.filter((_, idx) => idx !== indexToRemove);
    onChange(updated);
    if (isRemovingVideo) {
      showNotification('Video removed from gallery.');
    } else {
      showNotification(indexToRemove === 0 ? 'Primary image removed. Next photo became primary.' : 'Photo removed.');
    }
  };

  const handleMoveImage = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= images.length) return;
    const updated = [...images];
    const item = updated.splice(fromIndex, 1)[0];
    updated.splice(toIndex, 0, item);
    onChange(updated);
    if (toIndex === 0 && !isVideoUrl(item)) {
      showNotification('New primary image selected! BEST SELLERS will show this image.');
    }
  };

  const handleSetAsCover = (index: number) => {
    if (index === 0 || isVideoUrl(images[index])) return;
    const updated = [...images];
    const [chosen] = updated.splice(index, 1);
    updated.unshift(chosen);
    onChange(updated);
    showNotification('★ Selected as PRIMARY MAIN IMAGE. Homepage BEST SELLERS will automatically display this photo!');
  };

  const photoCount = images.filter((u) => !isVideoUrl(u)).length;
  const videoCount = images.filter((u) => isVideoUrl(u)).length;
  const primaryImageIndex = images.findIndex((u) => !isVideoUrl(u));
  const primaryImage = getPrimaryProductImage(images);
  const hasAnyPhoto = primaryImageIndex >= 0;

  return (
    <div className="space-y-4 bg-stone-50 border border-stone-200 p-4 sm:p-5">
      {/* Hidden file inputs */}
      <input
        ref={multiFileInputRef}
        type="file"
        multiple
        accept="image/*,video/mp4,video/quicktime,video/x-m4v,video/m4v,video/webm,.mp4,.mov,.m4v,.webm"
        className="hidden"
        onChange={handleMultiFileSelect}
      />
      <input
        ref={videoFileInputRef}
        type="file"
        multiple
        accept="video/mp4,video/quicktime,video/x-m4v,video/m4v,video/webm,video/*,.mp4,.mov,.m4v,.webm"
        className="hidden"
        onChange={handleVideoFileSelect}
      />
      <input
        ref={singleReplaceRef}
        type="file"
        accept="image/*,video/mp4,video/quicktime,video/x-m4v,video/m4v,video/webm,.mp4,.mov,.m4v,.webm"
        className="hidden"
        onChange={handleReplaceFileSelect}
      />
      <input
        ref={primaryUploadRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handlePrimaryUploadSelect}
      />

      {/* Header with Title and Primary Upload Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-stone-200">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-black">
              Product Photos &amp; Videos ({photoCount} photo{photoCount === 1 ? '' : 's'}
              {videoCount > 0 ? `, ${videoCount} video${videoCount === 1 ? '' : 's'}` : ''})
            </h4>
            {isUploading && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-800 bg-amber-50 px-2 py-0.5 border border-amber-200 animate-pulse">
                <RefreshCw className="w-3 h-3 animate-spin text-amber-600" />
                <span>
                  {uploadProgress && uploadProgress.total > 1
                    ? `Uploading media (${uploadProgress.current} of ${uploadProgress.total} completed)...`
                    : uploadProgress?.filename && uploadProgress?.stage === 'processing'
                    ? `Optimizing "${uploadProgress.filename}" for playback across all devices...`
                    : uploadProgress?.filename
                    ? `Uploading "${uploadProgress.filename}"${typeof uploadProgress.percent === 'number' ? ` (${uploadProgress.percent}%)` : ''}...`
                    : 'Uploading media to permanent storage...'}
                </span>
              </span>
            )}
          </div>
          <p className="text-[11px] text-stone-500 font-light mt-0.5">
            Upload product photos and videos (MP4, MOV, M4V, WebM — iPhone Photos &amp; Files supported).
          </p>
        </div>

        {/* Multi-file Upload Triggers */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isUploading}
            onClick={() => primaryUploadRef.current?.click()}
            className="px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-black text-[11px] tracking-wider uppercase font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs disabled:opacity-50"
            title="Upload a new photo directly as the primary image"
          >
            <Star className="w-3 h-3 fill-black" />
            <span>Upload New Main Image</span>
          </button>

          <button
            type="button"
            disabled={isUploading}
            onClick={() => multiFileInputRef.current?.click()}
            className="px-3 py-1.5 bg-black text-white hover:bg-stone-800 text-[11px] tracking-wider uppercase font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
          >
            <Upload className="w-3 h-3" />
            <span>Add Photos</span>
          </button>

          <button
            type="button"
            disabled={isUploading}
            onClick={() => videoFileInputRef.current?.click()}
            className="px-3 py-1.5 bg-stone-800 text-white hover:bg-black text-[11px] tracking-wider uppercase font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
            title="Upload one or more product videos (MP4, MOV, M4V, WebM)"
          >
            <Video className="w-3 h-3" />
            <span>Add Video</span>
          </button>
        </div>
      </div>

      {/* Upload Progress Bar */}
      {isUploading && uploadProgress && (uploadProgress.total > 1 || typeof uploadProgress.percent === 'number') && (
        <div className="space-y-1">
          <div className="w-full bg-stone-200 h-1.5 overflow-hidden rounded-xs">
            <div
              className={`h-full transition-all duration-300 ease-out ${
                uploadProgress.stage === 'processing' ? 'bg-amber-500 animate-pulse' : 'bg-black'
              }`}
              style={{
                width: `${
                  typeof uploadProgress.percent === 'number'
                    ? Math.max(5, uploadProgress.percent)
                    : Math.max(5, Math.round((uploadProgress.current / uploadProgress.total) * 100))
                }%`
              }}
            />
          </div>
          {uploadProgress.filename && (
            <p className="text-[10px] text-stone-500">
              {uploadProgress.stage === 'processing'
                ? 'Preserving quality & preparing video for iPhone, Android, and desktop playback...'
                : `Uploading ${uploadProgress.filename} (${uploadProgress.percent ?? 0}%)`}
            </p>
          )}
        </div>
      )}

      {/* Notification Toast */}
      {uploadFeedback && (
        <div className="p-2.5 bg-black text-white text-[11px] flex items-center justify-between tracking-wide animate-fade-in">
          <span className="flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5 text-amber-400" />
            {uploadFeedback}
          </span>
          <button
            type="button"
            onClick={() => setUploadFeedback(null)}
            className="text-stone-400 hover:text-white text-xs cursor-pointer ml-2"
          >
            ✕
          </button>
        </div>
      )}

      {/* Upload Error Banner */}
      {uploadError && (
        <div className="p-3 bg-red-50 border border-red-300 text-red-800 text-xs flex items-center justify-between animate-fade-in">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{uploadError}</span>
          </span>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="text-red-500 hover:text-red-800 text-xs font-bold cursor-pointer ml-2"
          >
            ✕
          </button>
        </div>
      )}

      {/* 1. PRIMARY COVER SHOWCASE CARD */}
      {hasAnyPhoto && primaryImage ? (
        <div className="p-3.5 bg-white border-2 border-stone-900 shadow-xs flex flex-col sm:flex-row items-start sm:items-center gap-4">
          <div className="relative w-24 h-24 sm:w-28 sm:h-28 bg-stone-100 border border-stone-200 shrink-0 overflow-hidden">
            <img
              src={primaryImage}
              alt={productName || 'Primary product image'}
              className="w-full h-full object-cover"
            />
            <span className="absolute top-1 left-1 px-1.5 py-0.5 bg-black text-amber-300 text-[8px] font-bold uppercase tracking-wider flex items-center gap-0.5 shadow-xs">
              <Star className="w-2.5 h-2.5 fill-amber-300" /> Primary
            </span>
          </div>

          <div className="flex-1 space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-[10px] uppercase font-bold tracking-[0.2em] text-stone-900 bg-amber-100 px-2 py-0.5 border border-amber-300">
                ★ Active Primary Main Image
              </span>
            </div>
            <p className="text-xs text-black font-medium">
              This photo is currently displayed on the <strong>BEST SELLERS</strong> homepage section and main product cards.
            </p>
            <p className="text-[10px] text-stone-500 font-light truncate max-w-md">
              URL: {primaryImage}
            </p>

            <div className="pt-2 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isUploading}
                onClick={() => {
                  setReplaceIndex(primaryImageIndex);
                  singleReplaceRef.current?.click();
                }}
                className="px-3 py-1 bg-stone-100 hover:bg-stone-200 text-black text-[10px] uppercase tracking-wider font-semibold border border-stone-300 inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Replace Main Image</span>
              </button>

              {photoCount > 1 && (
                <span className="text-[10px] text-stone-500 self-center">
                  Or click <strong>&ldquo;Set as Primary&rdquo;</strong> on any photo below to swap.
                </span>
              )}
            </div>
          </div>
        </div>
      ) : images.length === 0 ? (
        <div className="p-8 border-2 border-dashed border-stone-300 text-center bg-white">
          <AlertCircle className="w-8 h-8 mx-auto mb-2 text-stone-400" />
          <p className="text-xs font-medium uppercase tracking-wider text-stone-600 mb-1">
            No Photos or Videos Added Yet
          </p>
          <p className="text-[11px] text-stone-400 font-light max-w-sm mx-auto mb-4">
            Upload high-resolution photos and videos (MP4, MOV, M4V, WebM) of this jewellery piece to display in the product gallery.
          </p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => multiFileInputRef.current?.click()}
              className="px-4 py-2 bg-black text-white hover:bg-stone-800 text-xs uppercase tracking-wider font-medium cursor-pointer transition-colors"
            >
              Upload Photos
            </button>
            <button
              type="button"
              onClick={() => videoFileInputRef.current?.click()}
              className="px-4 py-2 bg-stone-800 text-white hover:bg-black text-xs uppercase tracking-wider font-medium cursor-pointer transition-colors"
            >
              Upload Video
            </button>
          </div>
        </div>
      ) : null}

      {/* 2. GALLERY GRID OF ALL PRODUCT PHOTOS & VIDEOS */}
      {images.length > 0 && (
        <div className="space-y-2 pt-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-stone-600">
              All Gallery Media (Reorder with arrows, preview videos before saving)
            </span>
            <span className="text-[10px] text-stone-400">
              Total {images.length} item(s)
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
            {images.map((mediaUrl, index) => {
              const isVideo = isVideoUrl(mediaUrl);
              const isCover = !isVideo && index === primaryImageIndex;
              return (
                <div
                  key={`${mediaUrl}-${index}`}
                  className={`relative bg-white border transition-all ${
                    isCover
                      ? 'border-black ring-2 ring-black shadow-sm'
                      : 'border-stone-200 hover:border-stone-400 shadow-2xs'
                  } group flex flex-col overflow-hidden`}
                >
                  {/* Thumbnail Photo or Video Preview */}
                  <div className="relative aspect-square bg-stone-100 overflow-hidden">
                    {isVideo ? (
                      <video
                        src={mediaUrl}
                        poster={getVideoPosterUrl(mediaUrl)}
                        controls
                        preload="metadata"
                        playsInline
                        muted
                        className="w-full h-full object-cover bg-stone-900"
                      />
                    ) : (
                      <img
                        src={mediaUrl}
                        alt={`Photo ${index + 1}`}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    )}

                    {/* Badge: Cover Image / Video / Position */}
                    {isCover ? (
                      <span className="absolute top-1.5 left-1.5 px-2 py-0.5 bg-black text-amber-300 text-[9px] uppercase tracking-wider font-bold flex items-center gap-1 shadow-sm pointer-events-none">
                        <Star className="w-2.5 h-2.5 fill-amber-300" /> Primary
                      </span>
                    ) : isVideo ? (
                      <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 bg-black/80 text-white text-[9px] uppercase tracking-wider font-medium inline-flex items-center gap-1 pointer-events-none">
                        <Film className="w-2.5 h-2.5 text-amber-300" /> Video #{index + 1}
                      </span>
                    ) : (
                      <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 bg-black/70 text-white text-[9px] uppercase tracking-wider font-light pointer-events-none">
                        #{index + 1}
                      </span>
                    )}
                  </div>

                  {/* Primary Action Button */}
                  {isVideo ? (
                    <div className="w-full py-1 bg-stone-800 text-stone-100 text-[9px] font-semibold uppercase tracking-wider text-center border-t border-stone-700">
                      Product Video
                    </div>
                  ) : !isCover ? (
                    <button
                      type="button"
                      onClick={() => handleSetAsCover(index)}
                      className="w-full py-1.5 bg-stone-900 hover:bg-black text-white hover:text-amber-300 text-[10px] font-semibold uppercase tracking-wider transition-colors flex items-center justify-center gap-1 cursor-pointer border-t border-stone-300"
                      title="Set this image as the primary cover shown in BEST SELLERS"
                    >
                      <Star className="w-3 h-3 fill-current" />
                      <span>Set as Primary</span>
                    </button>
                  ) : (
                    <div className="w-full py-1 bg-amber-400 text-black text-[9px] font-bold uppercase tracking-wider text-center border-t border-black">
                      Current Main Image
                    </div>
                  )}

                  {/* Secondary Controls: Reorder, Replace, Delete */}
                  <div className="p-1.5 bg-stone-50 border-t border-stone-200 flex items-center justify-between text-stone-600 text-xs">
                    {/* Reorder Arrows */}
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => handleMoveImage(index, index - 1)}
                        className="p-1 hover:text-black disabled:opacity-20 disabled:hover:text-stone-600 cursor-pointer"
                        title="Move left"
                      >
                        <ArrowLeft className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={index === images.length - 1}
                        onClick={() => handleMoveImage(index, index + 1)}
                        className="p-1 hover:text-black disabled:opacity-20 disabled:hover:text-stone-600 cursor-pointer"
                        title="Move right"
                      >
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>

                    {/* Replace button */}
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() => {
                        setReplaceIndex(index);
                        singleReplaceRef.current?.click();
                      }}
                      className="px-1.5 py-0.5 text-[9px] text-stone-700 hover:text-black hover:bg-stone-200 uppercase tracking-wider font-medium cursor-pointer transition-colors"
                      title="Replace with new photo or video (MP4, MOV, M4V, WebM)"
                    >
                      Replace
                    </button>

                    {/* Delete button */}
                    <button
                      type="button"
                      onClick={() => handleRemoveImage(index)}
                      className="p-1 text-stone-400 hover:text-red-600 cursor-pointer transition-colors"
                      title={isVideo ? 'Delete video' : 'Delete photo'}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Manual URL entry toggle */}
      <div className="pt-2 border-t border-stone-200 flex items-center justify-between">
        {!showUrlInput ? (
          <button
            type="button"
            onClick={() => setShowUrlInput(true)}
            className="text-[11px] text-stone-500 hover:text-black tracking-wider uppercase font-medium inline-flex items-center gap-1.5 cursor-pointer underline"
          >
            <LinkIcon className="w-3 h-3" />
            <span>Or paste direct photo or video URL</span>
          </button>
        ) : (
          <div className="w-full flex items-center gap-2">
            <input
              type="url"
              value={manualUrl}
              onChange={e => setManualUrl(e.target.value)}
              placeholder="https://... (.jpg, .png, .mp4, .mov, .m4v, .webm)"
              className="flex-1 bg-white border border-stone-300 p-2 text-xs text-black focus:border-black focus:outline-none"
            />
            <button
              type="button"
              onClick={handleAddManualUrl}
              className="px-3 py-2 bg-black text-white text-xs uppercase tracking-wider font-medium hover:bg-stone-800 cursor-pointer transition-colors"
            >
              Add URL
            </button>
            <button
              type="button"
              onClick={() => setShowUrlInput(false)}
              className="px-2 py-2 text-stone-400 hover:text-black text-xs cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
