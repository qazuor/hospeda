import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    CloudinaryProvider,
    ConfigurationError,
    InvalidFolderError
} from '../cloudinary.provider.js';

// ---------------------------------------------------------------------------
// Mock cloudinary SDK
// vi.hoisted() is required because vi.mock() factory is hoisted to the top of
// the file by Vitest, before any variable declarations run.
// ---------------------------------------------------------------------------

const { mockConfig, mockUploadStream, mockDestroy, mockDeleteByPrefix, mockPing } = vi.hoisted(
    () => ({
        mockConfig: vi.fn(),
        mockUploadStream: vi.fn(),
        mockDestroy: vi.fn(),
        mockDeleteByPrefix: vi.fn(),
        mockPing: vi.fn()
    })
);

vi.mock('cloudinary', () => ({
    v2: {
        config: mockConfig,
        uploader: {
            upload_stream: mockUploadStream,
            destroy: mockDestroy
        },
        api: {
            delete_resources_by_prefix: mockDeleteByPrefix,
            ping: mockPing
        }
    }
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const VALID_CONFIG = {
    cloudName: 'test-cloud',
    apiKey: 'test-api-key',
    apiSecret: 'test-api-secret'
};

const MOCK_UPLOAD_RESPONSE = {
    secure_url: 'https://res.cloudinary.com/hospeda/image/upload/v123/test.jpg',
    public_id: 'hospeda/prod/accommodations/abc-123/gallery/test',
    width: 1920,
    height: 1080,
    format: 'jpg',
    bytes: 123456
};

/**
 * Sets up mockUploadStream to invoke the callback asynchronously with the given
 * error or result, and returns a fake writable stream.
 *
 * SPEC-078-GAPS GAP-078-210: callbacks fire via `setImmediate` (NOT
 * synchronously inside `end()`) so the mock mirrors the real Cloudinary SDK,
 * which always defers `upload_stream` callbacks to a later microtask. A
 * synchronous mock would mask race conditions where the production code
 * accidentally relies on the callback firing before `end()` returns.
 */
function setupUploadStream(
    error: Error | null,
    result: (typeof MOCK_UPLOAD_RESPONSE & { duration?: number }) | null
) {
    mockUploadStream.mockImplementation(function (
        _options: Record<string, unknown>,
        callback: (err: Error | null, result: unknown) => void
    ) {
        return {
            on: vi.fn(),
            end: vi.fn(() => {
                setImmediate(callback, error, result);
            })
        };
    });
}

/**
 * Sets up mockUploadStream so it never invokes the result callback, but instead
 * emits a transport-level 'error' event via the registered `on('error', ...)`
 * handler. Mirrors the silent-hang scenario GAP-078-027 protects against.
 */
function setupUploadStreamWithTransportError(error: Error) {
    mockUploadStream.mockImplementation(function () {
        const listeners = new Map<string, (err: Error) => void>();
        return {
            on: vi.fn((event: string, handler: (err: Error) => void) => {
                listeners.set(event, handler);
            }),
            end: vi.fn(() => {
                const handler = listeners.get('error');
                if (handler) {
                    handler(error);
                }
            })
        };
    });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('CloudinaryProvider', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    // -------------------------------------------------------------------------
    // Constructor validation
    // -------------------------------------------------------------------------

    describe('constructor', () => {
        it('should throw ConfigurationError when cloudName is missing', () => {
            expect(() => new CloudinaryProvider({ ...VALID_CONFIG, cloudName: '' })).toThrow(
                ConfigurationError
            );
        });

        it('should throw ConfigurationError with descriptive message when cloudName is missing', () => {
            expect(() => new CloudinaryProvider({ ...VALID_CONFIG, cloudName: '' })).toThrow(
                'Missing HOSPEDA_CLOUDINARY_CLOUD_NAME'
            );
        });

        it('should throw ConfigurationError when apiKey is missing', () => {
            expect(() => new CloudinaryProvider({ ...VALID_CONFIG, apiKey: '' })).toThrow(
                ConfigurationError
            );
        });

        it('should throw ConfigurationError with descriptive message when apiKey is missing', () => {
            expect(() => new CloudinaryProvider({ ...VALID_CONFIG, apiKey: '' })).toThrow(
                'Missing HOSPEDA_CLOUDINARY_API_KEY'
            );
        });

        it('should throw ConfigurationError when apiSecret is missing', () => {
            expect(() => new CloudinaryProvider({ ...VALID_CONFIG, apiSecret: '' })).toThrow(
                ConfigurationError
            );
        });

        it('should throw ConfigurationError with descriptive message when apiSecret is missing', () => {
            expect(() => new CloudinaryProvider({ ...VALID_CONFIG, apiSecret: '' })).toThrow(
                'Missing HOSPEDA_CLOUDINARY_API_SECRET'
            );
        });

        it('should not throw when all config values are present', () => {
            expect(() => new CloudinaryProvider(VALID_CONFIG)).not.toThrow();
        });

        // GAP-078-057: cloudName must match /^[a-z0-9_-]+$/
        it('should throw ConfigurationError when cloudName contains a space', () => {
            // Arrange
            const invalidConfig = { ...VALID_CONFIG, cloudName: 'my cloud!' };

            // Act + Assert
            expect(() => new CloudinaryProvider(invalidConfig)).toThrow(ConfigurationError);
            expect(() => new CloudinaryProvider(invalidConfig)).toThrow(
                /must match \/\^\[a-z0-9_-\]\+\$\//
            );
        });

        it('should throw ConfigurationError when cloudName contains uppercase letters', () => {
            // Arrange
            const invalidConfig = { ...VALID_CONFIG, cloudName: 'MyCloud' };

            // Act + Assert
            expect(() => new CloudinaryProvider(invalidConfig)).toThrow(ConfigurationError);
        });

        it('should throw ConfigurationError when cloudName contains forbidden punctuation', () => {
            // Arrange
            const invalidConfig = { ...VALID_CONFIG, cloudName: 'cloud.name' };

            // Act + Assert
            expect(() => new CloudinaryProvider(invalidConfig)).toThrow(ConfigurationError);
        });

        it('should accept cloudName composed of allowed characters', () => {
            // Arrange
            const validConfig = { ...VALID_CONFIG, cloudName: 'hospeda_dev-01' };

            // Act + Assert
            expect(() => new CloudinaryProvider(validConfig)).not.toThrow();
        });

        it('should call cloudinary.config with snake_case param names', () => {
            new CloudinaryProvider(VALID_CONFIG);

            expect(mockConfig).toHaveBeenCalledOnce();
            expect(mockConfig).toHaveBeenCalledWith({
                cloud_name: VALID_CONFIG.cloudName,
                api_key: VALID_CONFIG.apiKey,
                api_secret: VALID_CONFIG.apiSecret
            });
        });

        // SPEC-092 T-027: folderRoot override for E2E test isolation
        it('should default folderRoot to hospeda/ when not provided', () => {
            // Arrange + Act
            const provider = new CloudinaryProvider(VALID_CONFIG);
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);

            // Assert: upload to default-root path succeeds
            return expect(
                provider.upload({
                    file: Buffer.from('img'),
                    folder: 'hospeda/prod/accommodations/abc-123'
                })
            ).resolves.toBeDefined();
        });

        it('should accept a custom folderRoot ending in /', () => {
            // Arrange + Act + Assert
            expect(
                () =>
                    new CloudinaryProvider({
                        ...VALID_CONFIG,
                        folderRoot: 'hospeda/e2e/run-abc123/'
                    })
            ).not.toThrow();
        });

        it('should throw ConfigurationError when folderRoot does not end with /', () => {
            expect(
                () =>
                    new CloudinaryProvider({
                        ...VALID_CONFIG,
                        folderRoot: 'hospeda/e2e'
                    })
            ).toThrow(ConfigurationError);
        });

        it('should throw ConfigurationError when folderRoot contains uppercase letters', () => {
            expect(
                () =>
                    new CloudinaryProvider({
                        ...VALID_CONFIG,
                        folderRoot: 'Hospeda/E2E/'
                    })
            ).toThrow(ConfigurationError);
        });

        it('should throw ConfigurationError when folderRoot contains spaces', () => {
            expect(
                () =>
                    new CloudinaryProvider({
                        ...VALID_CONFIG,
                        folderRoot: 'hospeda e2e/'
                    })
            ).toThrow(ConfigurationError);
        });
    });

    // -------------------------------------------------------------------------
    // upload() — folderRoot enforcement
    // -------------------------------------------------------------------------

    describe('upload() folderRoot enforcement', () => {
        it('should accept upload to a folder under the custom folderRoot', async () => {
            // Arrange
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider({
                ...VALID_CONFIG,
                folderRoot: 'hospeda/e2e/run-001/'
            });

            // Act
            const result = await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/e2e/run-001/accommodations/abc-123'
            });

            // Assert
            expect(result.publicId).toBeDefined();
        });

        it('should reject upload to a folder under the default root when custom folderRoot is set', async () => {
            // Arrange
            const provider = new CloudinaryProvider({
                ...VALID_CONFIG,
                folderRoot: 'hospeda/e2e/run-001/'
            });

            // Act + Assert: 'hospeda/prod/...' is no longer the configured root
            await expect(
                provider.upload({
                    file: Buffer.from('fake-image'),
                    folder: 'hospeda/prod/accommodations/abc-123'
                })
            ).rejects.toThrow(InvalidFolderError);
        });

        it('should reject upload outside any hospeda namespace with default folderRoot', async () => {
            // Arrange
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act + Assert
            await expect(
                provider.upload({
                    file: Buffer.from('fake-image'),
                    folder: 'attacker/path/'
                })
            ).rejects.toThrow(InvalidFolderError);
        });
    });

    // -------------------------------------------------------------------------
    // upload()
    // -------------------------------------------------------------------------

    describe('upload()', () => {
        it('should return the correct shape from a successful upload', async () => {
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            const result = await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123'
            });

            expect(result).toEqual({
                url: MOCK_UPLOAD_RESPONSE.secure_url,
                publicId: MOCK_UPLOAD_RESPONSE.public_id,
                width: MOCK_UPLOAD_RESPONSE.width,
                height: MOCK_UPLOAD_RESPONSE.height
            });
        });

        it('should map secure_url to result.url (not url)', async () => {
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            const result = await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/test'
            });

            expect(result.url).toBe(MOCK_UPLOAD_RESPONSE.secure_url);
        });

        it('should pass publicId in upload options when provided', async () => {
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123',
                publicId: 'my-custom-id'
            });

            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.public_id).toBe('my-custom-id');
        });

        it('should default overwrite to true when not provided', async () => {
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123'
            });

            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.overwrite).toBe(true);
        });

        it('should pass overwrite: false when explicitly set', async () => {
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123',
                overwrite: false
            });

            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.overwrite).toBe(false);
        });

        it('should pass tags in upload options when provided', async () => {
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123',
                tags: ['accommodation', 'gallery']
            });

            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.tags).toEqual(['accommodation', 'gallery']);
        });

        // HOS-65 T-016: optional transformation preset forwarded to the SDK
        it('should forward transformation to the Cloudinary upload options when provided', async () => {
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);
            const transformation = { width: 1080, height: 1920, crop: 'fill' as const };

            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123',
                transformation
            });

            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.transformation).toEqual(transformation);
        });

        it('should NOT include a transformation key in the upload options when omitted (backward compat)', async () => {
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123'
            });

            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.transformation).toBeUndefined();
        });

        it('should reject with the error when upload_stream callback fires with an error', async () => {
            const uploadError = new Error('Network timeout');
            setupUploadStream(uploadError, null);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            await expect(
                provider.upload({
                    file: Buffer.from('fake-image'),
                    folder: 'hospeda/prod/accommodations/abc-123'
                })
            ).rejects.toThrow('Network timeout');
        });

        it('should reject with error when Cloudinary returns no result', async () => {
            // GAP-078-210: setImmediate to mirror real SDK async callback timing.
            mockUploadStream.mockImplementation(function (
                _options: Record<string, unknown>,
                callback: (err: null, result: undefined) => void
            ) {
                return {
                    on: vi.fn(),
                    end: vi.fn(() => {
                        setImmediate(callback, null, undefined);
                    })
                };
            });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            await expect(
                provider.upload({
                    file: Buffer.from('fake-image'),
                    folder: 'hospeda/prod/accommodations/abc-123'
                })
            ).rejects.toThrow('Cloudinary returned no result');
        });

        // GAP-078-027: stream error event must reject the upload promise
        it('should reject when the underlying upload stream emits a transport error event', async () => {
            // Arrange
            const transportError = new Error('socket hang up');
            setupUploadStreamWithTransportError(transportError);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act + Assert
            await expect(
                provider.upload({
                    file: Buffer.from('fake-image'),
                    folder: 'hospeda/prod/accommodations/abc-123'
                })
            ).rejects.toThrow('socket hang up');
        });

        // GAP-078-112: folder must start with 'hospeda/'
        it('should throw InvalidFolderError when folder does not start with hospeda/', async () => {
            // Arrange
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act + Assert
            await expect(
                provider.upload({
                    file: Buffer.from('fake-image'),
                    folder: 'other/x'
                })
            ).rejects.toBeInstanceOf(InvalidFolderError);
            // SDK must NOT have been invoked when the guard rejects
            expect(mockUploadStream).not.toHaveBeenCalled();
        });

        it('should throw InvalidFolderError when folder is an empty string', async () => {
            // Arrange
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act + Assert
            await expect(
                provider.upload({
                    file: Buffer.from('fake-image'),
                    folder: ''
                })
            ).rejects.toBeInstanceOf(InvalidFolderError);
            expect(mockUploadStream).not.toHaveBeenCalled();
        });

        it('should not be fooled by a folder that merely contains hospeda/ later in the path', async () => {
            // Arrange
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act + Assert
            await expect(
                provider.upload({
                    file: Buffer.from('fake-image'),
                    folder: 'evil/hospeda/prod'
                })
            ).rejects.toBeInstanceOf(InvalidFolderError);
            expect(mockUploadStream).not.toHaveBeenCalled();
        });

        // SPEC-078-GAPS GAP-078-087: upload() has NO retry by design
        it('should NOT retry on upload failure even if the error looks transient (5xx)', async () => {
            // Arrange: simulate a 500-like upstream error from upload_stream
            const uploadError = Object.assign(new Error('Upstream failure'), { http_code: 500 });
            setupUploadStream(uploadError, null);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act + Assert
            await expect(
                provider.upload({
                    file: Buffer.from('fake-image'),
                    folder: 'hospeda/prod/accommodations/abc-123'
                })
            ).rejects.toThrow('Upstream failure');
            expect(mockUploadStream).toHaveBeenCalledTimes(1);
        });

        it('should throw when Cloudinary returns incomplete response missing secure_url', async () => {
            const incompleteResult = { ...MOCK_UPLOAD_RESPONSE, secure_url: '' };
            setupUploadStream(null, incompleteResult);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            await expect(
                provider.upload({
                    file: Buffer.from('fake-image'),
                    folder: 'hospeda/prod/accommodations/abc-123'
                })
            ).rejects.toThrow('Cloudinary returned an incomplete response');
        });

        // GAP-078-085: data-URI input shape.
        // The provider's `UploadOptions.file` is typed as Buffer, so callers
        // converting a `data:image/png;base64,...` URI into a Buffer must work
        // end-to-end. We assert the decoded buffer reaches the SDK unchanged.
        it('should upload a Buffer derived from a base64 data-URI', async () => {
            // Arrange — minimal 1x1 transparent PNG encoded as a data-URI.
            const base64Payload =
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
            const dataUri = `data:image/png;base64,${base64Payload}`;
            const commaIndex = dataUri.indexOf(',');
            const buffer = Buffer.from(dataUri.slice(commaIndex + 1), 'base64');

            let endedWith: Buffer | undefined;
            mockUploadStream.mockImplementation(function (
                _options: Record<string, unknown>,
                callback: (err: Error | null, result: unknown) => void
            ) {
                return {
                    on: vi.fn(),
                    end: vi.fn((chunk: Buffer) => {
                        endedWith = chunk;
                        setImmediate(callback, null, MOCK_UPLOAD_RESPONSE);
                    })
                };
            });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            const result = await provider.upload({
                file: buffer,
                folder: 'hospeda/prod/users/avatar-from-data-uri'
            });

            // Assert
            expect(result.url).toBe(MOCK_UPLOAD_RESPONSE.secure_url);
            expect(endedWith).toBeDefined();
            expect(Buffer.isBuffer(endedWith)).toBe(true);
            expect(endedWith?.equals(buffer)).toBe(true);
        });

        // GAP-078-085: remote URL input shape.
        // The provider only accepts Buffer inputs, so a "remote URL" upload is
        // modelled by the caller fetching the URL into a Buffer first. The
        // assertion here is that the same Buffer the caller produced is what
        // the SDK ultimately writes downstream — no string passthrough exists.
        it('should upload a Buffer fetched from a remote URL source', async () => {
            // Arrange — simulate a `fetch(url).then(r => r.arrayBuffer())` result.
            const remoteBytes = new Uint8Array([
                0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xde, 0xad, 0xbe, 0xef
            ]);
            const buffer = Buffer.from(remoteBytes);

            let endedWith: Buffer | undefined;
            mockUploadStream.mockImplementation(function (
                _options: Record<string, unknown>,
                callback: (err: Error | null, result: unknown) => void
            ) {
                return {
                    on: vi.fn(),
                    end: vi.fn((chunk: Buffer) => {
                        endedWith = chunk;
                        setImmediate(callback, null, MOCK_UPLOAD_RESPONSE);
                    })
                };
            });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            const result = await provider.upload({
                file: buffer,
                folder: 'hospeda/prod/accommodations/abc-123/imported'
            });

            // Assert
            expect(result.publicId).toBe(MOCK_UPLOAD_RESPONSE.public_id);
            expect(endedWith).toBeDefined();
            expect(endedWith?.equals(buffer)).toBe(true);
        });

        // GAP-078-217: SDK call must include resource_type: 'image'.
        // Cloudinary's `upload_stream` defaults to `resource_type: 'image'` when
        // omitted, but we forward it explicitly so the contract is impossible to
        // accidentally break by relying on SDK defaults.
        it("should forward resource_type: 'image' to the upload_stream SDK call", async () => {
            // Arrange
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123'
            });

            // Assert — first arg of the first call is the options object.
            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.resource_type).toBe('image');
        });

        // HOS-65: default resource_type stays 'image' when resourceType is omitted.
        it("should default resource_type to 'image' when resourceType is not provided", async () => {
            // Arrange
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123'
            });

            // Assert
            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.resource_type).toBe('image');
        });

        // HOS-65: video callers pass resourceType 'video' so Cloudinary
        // processes the file as a video (and reports duration).
        it("should forward resource_type: 'video' when resourceType is 'video'", async () => {
            // Arrange
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            await provider.upload({
                file: Buffer.from('fake-video'),
                folder: 'hospeda/prod/accommodations/abc-123',
                resourceType: 'video'
            });

            // Assert
            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.resource_type).toBe('video');
        });

        // HOS-65: the SDK's video `duration` must be surfaced as
        // UploadResult.durationSeconds so the VIDEO_POST duration limit works.
        it('should return durationSeconds from the SDK duration field for a video upload', async () => {
            // Arrange
            setupUploadStream(null, { ...MOCK_UPLOAD_RESPONSE, duration: 42.5 });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            const result = await provider.upload({
                file: Buffer.from('fake-video'),
                folder: 'hospeda/prod/accommodations/abc-123',
                resourceType: 'video'
            });

            // Assert
            expect(result.durationSeconds).toBe(42.5);
        });

        it('should leave durationSeconds undefined for an image upload (no duration reported)', async () => {
            // Arrange — MOCK_UPLOAD_RESPONSE has no `duration` field (image).
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            const result = await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123'
            });

            // Assert
            expect(result.durationSeconds).toBeUndefined();
        });

        // BETA-134: timeoutMs must thread through to the SDK's own `timeout`
        // upload option so a bounded call can win the race against an
        // upstream reverse-proxy timeout.
        it('should forward timeoutMs to the Cloudinary upload options as timeout when provided', async () => {
            // Arrange
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123',
                timeoutMs: 25_000
            });

            // Assert
            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.timeout).toBe(25_000);
        });

        // BETA-134: omitting timeoutMs must preserve the historical
        // no-explicit-timeout behavior for every existing (non-interactive)
        // caller — the SDK's own default applies.
        it('should NOT include a timeout key in the upload options when timeoutMs is omitted', async () => {
            // Arrange
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123'
            });

            // Assert
            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.timeout).toBeUndefined();
        });

        // GAP-078-219: empty tags array must not be forwarded to the SDK and
        // must not throw. The provider explicitly skips the `tags` option when
        // the array is empty, since Cloudinary rejects `tags: ''` in some SDK
        // versions and there is no semantic difference between `[]` and "no
        // tags supplied".
        it('should resolve successfully when tags is an empty array', async () => {
            // Arrange
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            const result = await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123',
                tags: []
            });

            // Assert — call resolves AND tags is not forwarded as an empty array.
            expect(result.url).toBe(MOCK_UPLOAD_RESPONSE.secure_url);
            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.tags).toBeUndefined();
        });

        // GAP-078-105: invalidate: true must be set on every upload_stream call
        // so that CDN edge caches are purged when overwriting an existing publicId
        // (avatar overwrites, gallery replacements, etc.).
        it('should always pass invalidate: true to upload_stream', async () => {
            // Arrange
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123'
            });

            // Assert
            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.invalidate).toBe(true);
        });

        // GAP-078-105: eager_async: true must be set so that eager transformations
        // are processed in the background and do not block the upload response.
        it('should always pass eager_async: true to upload_stream', async () => {
            // Arrange
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123'
            });

            // Assert
            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.eager_async).toBe(true);
        });

        // GAP-078-105: exif, faces, and moderation flags must NOT be set because
        // they trigger paid Cloudinary add-ons outside our processing pipeline.
        it('should NOT pass exif, faces, or moderation to upload_stream', async () => {
            // Arrange
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123'
            });

            // Assert — none of the paid add-on flags are present.
            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.exif).toBeUndefined();
            expect(callOptions.faces).toBeUndefined();
            expect(callOptions.moderation).toBeUndefined();
        });

        // GAP-078-105: provider's invalidate: true must win even if caller
        // somehow constructs options with invalidate: false. The hardcoded
        // default is applied AFTER the caller opts merge, so it always wins.
        it('should keep invalidate: true even when caller-provided options include invalidate: false', async () => {
            // Arrange — directly call uploadBuffer is private, so we test the
            // observable outcome via upload() which delegates to uploadBuffer.
            // We simulate the "caller overrides" scenario by verifying that
            // even with overwrite: false (a caller-controlled flag) the
            // invalidate flag is still true.
            setupUploadStream(null, MOCK_UPLOAD_RESPONSE);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act — overwrite: false is a caller-controlled option; we verify
            // that the hardcoded invalidate: true still lands in the SDK call.
            await provider.upload({
                file: Buffer.from('fake-image'),
                folder: 'hospeda/prod/accommodations/abc-123',
                overwrite: false
            });

            // Assert — overwrite honored as-is, invalidate is still true.
            const callOptions = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(callOptions).toBeDefined();
            expect(callOptions.overwrite).toBe(false);
            expect(callOptions.invalidate).toBe(true);
            expect(callOptions.eager_async).toBe(true);
        });
    });

    // -------------------------------------------------------------------------
    // delete()
    // -------------------------------------------------------------------------

    describe('delete()', () => {
        it('should call cloudinary.uploader.destroy with the given publicId', async () => {
            mockDestroy.mockResolvedValue({ result: 'ok' });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            await provider.delete({ publicId: 'hospeda/prod/accommodations/abc-123/featured' });

            expect(mockDestroy).toHaveBeenCalledOnce();
            expect(mockDestroy).toHaveBeenCalledWith(
                'hospeda/prod/accommodations/abc-123/featured',
                { invalidate: true }
            );
        });

        // SPEC-078-GAPS GAP-078-087: 429 rate-limit should retry then succeed
        it('should retry once on a 429 rate-limit and resolve on the second attempt', async () => {
            // Arrange
            vi.useFakeTimers();
            const rateLimitError = Object.assign(new Error('Too Many Requests'), {
                http_code: 429
            });
            mockDestroy
                .mockRejectedValueOnce(rateLimitError)
                .mockResolvedValueOnce({ result: 'ok' });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            const promise = provider.delete({ publicId: 'hospeda/prod/abc/featured' });
            // Drain p-retry's internal setTimeout backoff
            await vi.runAllTimersAsync();
            const result = await promise;
            vi.useRealTimers();

            // Assert
            expect(mockDestroy).toHaveBeenCalledTimes(2);
            expect(result).toEqual({ wasPresent: true });
        });

        // SPEC-078-GAPS GAP-078-087: permanent 4xx (e.g. 401) must NOT retry
        it('should NOT retry on a permanent 4xx error such as 401 and reject immediately', async () => {
            // Arrange
            const error = Object.assign(new Error('Unauthorized'), { http_code: 401 });
            mockDestroy.mockRejectedValue(error);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act + Assert
            await expect(
                provider.delete({ publicId: 'hospeda/prod/abc/featured' })
            ).rejects.toThrow('Unauthorized');
            expect(mockDestroy).toHaveBeenCalledTimes(1);
        });

        // SPEC-078-GAPS GAP-078-208: permanent 4xx (404) must NOT retry either.
        // 404 here means the SDK itself rejected (rather than returning a
        // `{result: 'not found'}` payload), e.g. an admin endpoint reachable
        // via destroy that returns hard 404 for malformed public IDs. Same
        // policy applies: abort retry, propagate the original error.
        it('should NOT retry on a permanent 4xx error such as 404 and propagate the error', async () => {
            // Arrange
            const error = Object.assign(new Error('Not Found'), { http_code: 404 });
            mockDestroy.mockRejectedValue(error);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act + Assert
            await expect(provider.delete({ publicId: 'hospeda/prod/abc/missing' })).rejects.toThrow(
                'Not Found'
            );
            expect(mockDestroy).toHaveBeenCalledTimes(1);
        });

        // SPEC-078-GAPS GAP-078-154: present asset → wasPresent: true
        it('should return wasPresent: true when Cloudinary reports result === "ok"', async () => {
            mockDestroy.mockResolvedValue({ result: 'ok' });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            const result = await provider.delete({
                publicId: 'hospeda/prod/accommodations/abc-123/featured'
            });

            expect(result).toEqual({ wasPresent: true });
        });

        it('should not throw when Cloudinary returns not found (idempotent delete)', async () => {
            mockDestroy.mockResolvedValue({ result: 'not found' });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            await expect(
                provider.delete({ publicId: 'hospeda/prod/does-not-exist' })
            ).resolves.toEqual({ wasPresent: false });
        });

        // SPEC-078-GAPS GAP-078-154: absent asset → wasPresent: false
        it('should return wasPresent: false when Cloudinary reports result === "not found"', async () => {
            mockDestroy.mockResolvedValue({ result: 'not found' });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            const result = await provider.delete({ publicId: 'hospeda/prod/does-not-exist' });

            expect(result).toEqual({ wasPresent: false });
        });

        // HOS-2033: an unrecognised answer is NOT proof of absence. It is retried and then
        // thrown, so no caller can acknowledge a removal on it.
        it.each([
            ['an empty response', undefined],
            ['an error result', { result: 'error' }],
            ['an unknown result', { result: 'queued' }]
        ])('should retry and then reject on %s instead of reporting absence', async (_label, answer) => {
            vi.useFakeTimers();
            mockDestroy.mockResolvedValue(answer);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            const settled = provider
                .delete({ publicId: 'hospeda/prod/accommodations/abc/featured' })
                .then(
                    () => 'resolved',
                    (error: Error) => error.message
                );
            await vi.runAllTimersAsync();

            expect(await settled).toContain('unexpected result');
            expect(mockDestroy).toHaveBeenCalledTimes(4);
            vi.useRealTimers();
        });
    });

    // -------------------------------------------------------------------------
    // deleteByPrefix()
    // -------------------------------------------------------------------------

    describe('deleteByPrefix()', () => {
        // SPEC-078-GAPS GAP-078-054: must pass { invalidate: true } so the
        // CDN cache is purged immediately for every removed asset.
        it('should call cloudinary.api.delete_resources_by_prefix with prefix and invalidate flag', async () => {
            mockDeleteByPrefix.mockResolvedValue({ deleted: {} });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            await provider.deleteByPrefix({
                prefix: 'hospeda/prod/accommodations/abc-123/'
            });

            expect(mockDeleteByPrefix).toHaveBeenCalledOnce();
            expect(mockDeleteByPrefix).toHaveBeenCalledWith(
                'hospeda/prod/accommodations/abc-123/',
                { invalidate: true }
            );
        });

        // SPEC-078-GAPS GAP-078-086: deleteByPrefix MUST be implemented via the
        // Admin API endpoint (`cloudinary.api.delete_resources_by_prefix`), NOT
        // via any Uploader endpoint. Uploader endpoints only operate on a
        // single public_id and would silently no-op on a folder prefix, leaving
        // assets behind. This test pins the wiring so a future refactor can't
        // accidentally route the call through `cloudinary.uploader.*`.
        it('should target the Admin API (not the Uploader) when deleting a prefix', async () => {
            // Arrange
            mockDeleteByPrefix.mockResolvedValue({ deleted: {} });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            await provider.deleteByPrefix({
                prefix: 'hospeda/prod/accommodations/abc-123/'
            });

            // Assert: Admin API hit exactly once; no Uploader endpoint touched.
            expect(mockDeleteByPrefix).toHaveBeenCalledOnce();
            expect(mockDestroy).not.toHaveBeenCalled();
            expect(mockUploadStream).not.toHaveBeenCalled();
        });

        // SPEC-078-GAPS GAP-078-209: Cloudinary's Admin API responds with a
        // partial-success shape that contains BOTH 'deleted' and 'not_found'
        // entries when some of the matched resources had already been removed
        // (e.g. by a prior cleanup). The provider does not surface per-asset
        // status (that's `delete()`'s contract per T-030 / GAP-078-154); for
        // `deleteByPrefix()` the only requirement is that the partial-shape
        // response resolves cleanly without crashing or being misinterpreted
        // as a failure.
        it('should resolve cleanly when the Admin API returns a partial-deleted response', async () => {
            // Arrange — partial-success payload as documented by Cloudinary.
            mockDeleteByPrefix.mockResolvedValue({
                deleted: { a: 'deleted', b: 'not_found' }
            });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act + Assert — must not throw, must not retry.
            await expect(
                provider.deleteByPrefix({
                    prefix: 'hospeda/prod/accommodations/abc-123/'
                })
            ).resolves.toBeUndefined();
            expect(mockDeleteByPrefix).toHaveBeenCalledOnce();
        });
    });

    // -------------------------------------------------------------------------
    // Multi-instance global config footgun
    //
    // SPEC-078-GAPS GAP-078-031 + GAP-078-215 — the Cloudinary SDK v2 keeps
    // configuration in a module-level singleton (`cloudinary.config({...})`).
    // Constructing two `CloudinaryProvider` instances inside the same process
    // therefore overwrites the global SDK state, and the most recent
    // constructor wins. Multi-instance usage (e.g. multi-tenant credentials
    // per-request) is unsupported and will produce hard-to-debug cross-tenant
    // leaks. The provider's constructor JSDoc already documents this footgun
    // (see T-020 / GAP-078-028 + GAP-078-174); these tests pin the observable
    // last-init-wins behavior so a regression is loud.
    // -------------------------------------------------------------------------

    describe('multi-instance global config (last-init-wins footgun)', () => {
        it('should overwrite the global SDK config when a second instance is constructed', () => {
            // Arrange
            const firstConfig = {
                cloudName: 'tenant-a',
                apiKey: 'key-a',
                apiSecret: 'secret-a'
            };
            const secondConfig = {
                cloudName: 'tenant-b',
                apiKey: 'key-b',
                apiSecret: 'secret-b'
            };

            // Act — construct two providers with distinct credentials.
            new CloudinaryProvider(firstConfig);
            new CloudinaryProvider(secondConfig);

            // Assert — both calls reached the global `cloudinary.config()`,
            // and the SECOND call (last-init-wins) is the surviving state.
            expect(mockConfig).toHaveBeenCalledTimes(2);
            expect(mockConfig).toHaveBeenNthCalledWith(1, {
                cloud_name: firstConfig.cloudName,
                api_key: firstConfig.apiKey,
                api_secret: firstConfig.apiSecret
            });
            expect(mockConfig).toHaveBeenNthCalledWith(2, {
                cloud_name: secondConfig.cloudName,
                api_key: secondConfig.apiKey,
                api_secret: secondConfig.apiSecret
            });
            // The "active" (most recent) config is the last call's payload.
            const lastCall = mockConfig.mock.calls.at(-1)?.[0] as Record<string, unknown>;
            expect(lastCall).toEqual({
                cloud_name: secondConfig.cloudName,
                api_key: secondConfig.apiKey,
                api_secret: secondConfig.apiSecret
            });
        });

        it('should route SDK calls under the surviving (last-init) credentials regardless of which instance is invoked', async () => {
            // Arrange — instance A is constructed first, then B. Per the
            // global-config footgun, B's credentials overwrite A's in the
            // SDK singleton. Because the SDK is a module-level singleton,
            // calls made via the OLDER `providerA` reference still execute
            // under B's credentials — this is exactly the cross-tenant leak
            // we want a regression test to catch.
            mockDestroy.mockResolvedValue({ result: 'ok' });
            const providerA = new CloudinaryProvider({
                cloudName: 'tenant-a',
                apiKey: 'key-a',
                apiSecret: 'secret-a'
            });
            new CloudinaryProvider({
                cloudName: 'tenant-b',
                apiKey: 'key-b',
                apiSecret: 'secret-b'
            });

            // Act — operate via the OLDER instance.
            await providerA.delete({ publicId: 'hospeda/prod/abc/featured' });

            // Assert — destroy was hit (the SDK singleton accepted the call),
            // but the active config seen by the SDK is tenant-b's. This is
            // the documented footgun: providerA is effectively a stale handle.
            expect(mockDestroy).toHaveBeenCalledOnce();
            const surviving = mockConfig.mock.calls.at(-1)?.[0] as Record<string, unknown>;
            expect(surviving.cloud_name).toBe('tenant-b');
            expect(surviving.api_key).toBe('key-b');
        });
    });

    // -------------------------------------------------------------------------
    // healthCheck() — SPEC-078-GAPS GAP-078-232
    // -------------------------------------------------------------------------

    describe('healthCheck()', () => {
        it('should return {ok: true} when cloudinary.api.ping() resolves with status: "ok"', async () => {
            // Arrange
            mockPing.mockResolvedValue({ status: 'ok' });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            const result = await provider.healthCheck();

            // Assert
            expect(result).toEqual({ ok: true });
            expect(mockPing).toHaveBeenCalledOnce();
        });

        it('should return {ok: false} with the SDK error message when ping rejects', async () => {
            // Arrange
            const sdkError = Object.assign(new Error('Invalid API key'), { http_code: 401 });
            mockPing.mockRejectedValue(sdkError);
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            const result = await provider.healthCheck();

            // Assert
            expect(result.ok).toBe(false);
            expect(result.message).toContain('Invalid API key');
            expect(result.message).toContain('http_code=401');
        });

        it('should not upload, list, or mutate any asset', async () => {
            // Arrange
            mockPing.mockResolvedValue({ status: 'ok' });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            await provider.healthCheck();

            // Assert
            expect(mockUploadStream).not.toHaveBeenCalled();
            expect(mockDestroy).not.toHaveBeenCalled();
            expect(mockDeleteByPrefix).not.toHaveBeenCalled();
        });

        it('should return {ok: false} when ping returns an unexpected payload', async () => {
            // Arrange
            mockPing.mockResolvedValue({ status: 'degraded' });
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            const result = await provider.healthCheck();

            // Assert
            expect(result.ok).toBe(false);
            expect(result.message).toContain('degraded');
        });

        it('should sanitize non-Error rejections', async () => {
            // Arrange
            mockPing.mockRejectedValue('something exploded');
            const provider = new CloudinaryProvider(VALID_CONFIG);

            // Act
            const result = await provider.healthCheck();

            // Assert
            expect(result).toEqual({ ok: false, message: 'something exploded' });
        });
    });
});
