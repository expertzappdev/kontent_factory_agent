/**
 * Abstract Base Class for Image Generation Adapters.
 * All concrete providers (Merge, OpenAI, fal.ai) must extend this.
 */
export class BaseImageAdapter {
  constructor() {
    if (this.constructor === BaseImageAdapter) {
      throw new Error("BaseImageAdapter is abstract and cannot be instantiated.");
    }
  }

  /**
   * Generate an image.
   * @param {Object} options - Generation options.
   * @param {string} options.model - The model ID (e.g., 'dall-e-3', 'flux-pro').
   * @param {string} options.prompt - The image generation prompt.
   * @param {string} [options.negativePrompt] - Negative prompt, if supported.
   * @param {string} [options.size] - Dimensions (e.g., '1024x1024').
   * @param {string} [options.quality] - Quality (e.g., 'hd', 'standard').
   * @param {string} [options.style] - Style (e.g., 'vivid', 'natural').
   * @returns {Promise<Object>} - The raw response from the underlying provider.
   */
  async generateImage(options) {
    throw new Error("Method 'generateImage()' must be implemented by subclasses.");
  }

  /**
   * List available models from this provider.
   * @returns {Promise<Array<{id: string, object: string}>>}
   */
  async listModels() {
    throw new Error("Method 'listModels()' must be implemented by subclasses.");
  }
}
