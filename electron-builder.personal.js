// Personal build (`npm run dist`): the public config plus whatever models and Mixamo clips are on this disk.
// Keep these installers to yourself: Mixamo clips can't be redistributed. On first run the app copies the
// bundled files to %APPDATA%\Desk Pet, so updates from the public releases keep them.
const base = require('./package.json').build;

module.exports = {
  ...base,
  files: [...base.files, 'models/**/*.vrm', 'models/**/*.glb', 'animations/*.fbx', 'animations/*.json'],
};
