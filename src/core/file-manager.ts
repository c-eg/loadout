export interface FileManager {
  openFolder(folder: string): Promise<void>;
}
