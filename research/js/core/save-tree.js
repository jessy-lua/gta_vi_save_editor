// SPDX-License-Identifier: Apache-2.0
// Turn a directory listing into the container tree the editor works with,
// and load a container into an editable document.
(function (GTA) {
  'use strict';

  const VERSION_PATTERN = /^v(\d+)$/;

  function groupContainers(files) {
    const containers = new Map();
    for (const file of files) {
      const parts = String(file.path).split('/').filter(Boolean);
      if (parts.length < 3) continue;
      const [dirName, version] = parts;
      if (!VERSION_PATTERN.test(version)) continue;
      const identity = GTA.xboxContainer.describeContainerName(dirName);
      if (!identity.id) continue;
      if (!containers.has(dirName)) {
        containers.set(dirName, { dirName, base: identity.base, id: identity.id, versions: new Map() });
      }
      const container = containers.get(dirName);
      if (!container.versions.has(version)) container.versions.set(version, { version, files: new Map() });
      container.versions.get(version).files.set(parts[parts.length - 1], file.path);
    }
    return [...containers.values()]
      .map(container => ({
        ...container,
        versions: [...container.versions.values()]
          .map(entry => ({ ...entry, files: [...entry.files.entries()].map(([name, path]) => ({ name, path })) }))
          .sort((a, b) => Number(a.version.slice(1)) - Number(b.version.slice(1)))
      }))
      .sort((a, b) => a.base.localeCompare(b.base));
  }

  /**
   * Read every block of one container version and describe the payload.
   */
  async function loadContainer(container, version) {
    const fileMap = new Map(version.files.map(file => [file.name, file.path]));
    const manifestPath = fileMap.get('manifest');
    if (!manifestPath) {
      const error = new Error('This container version has no manifest.');
      error.code = 'GTA_CONTAINER_NO_MANIFEST';
      throw error;
    }
    const manifestBytes = await GTA.storage.readFile(manifestPath);
    const manifestNames = GTA.xboxContainer.parseManifest(manifestBytes);
    const names = GTA.xboxContainer.blockNames(manifestNames);

    const blocks = [];
    for (const [fileName, path] of fileMap) {
      if (fileName === 'manifest') continue;
      const bytes = await GTA.storage.readFile(path);
      const index = Number(fileName);
      blocks.push({
        fileName,
        path,
        name: names[index] || 'block ' + fileName,
        size: bytes.length,
        bytes
      });
    }
    blocks.sort((a, b) => Number(a.fileName) - Number(b.fileName));

    const dataBlock = blocks.find(block => block.name === 'Save Game Data') || blocks[0] || null;
    const headerBlock = blocks.find(block => block.name === 'Save Game Header') || blocks[1] || null;

    const document = {
      container,
      version,
      versionLabel: version.version,
      manifestNames,
      blocks,
      dataBlock,
      headerBlock,
      asav: null,
      payloadKind: null,
      settings: null,
      profile: null,
      story: null,
      signature: null,
      warnings: []
    };

    // The game checks the "Save Game Header" block against the data block
    // every time it loads a save, so the editor has to know up front whether
    // the pair on disk still agrees.
    if (dataBlock && headerBlock && headerBlock.bytes.length === GTA.signature.HEADER_SIZE) {
      document.signature = GTA.signature.verify(headerBlock.bytes, dataBlock.bytes);
      if (!document.signature.ok) {
        document.warnings.push(
          'The save signature does not match the data block. The game will reject this save until the header is rebuilt.'
        );
      }
    }

    if (!dataBlock) {
      document.warnings.push('This container has no data block.');
      return document;
    }

    let asav;
    try {
      asav = GTA.asav.parseAsav(dataBlock.bytes);
    } catch (cause) {
      document.warnings.push('The data block is not a readable ASAV container: ' + cause.message);
      return document;
    }
    document.asav = asav;

    if (asav.kindId === 'settings') {
      const text = GTA.bytes.text(asav.payload);
      try {
        document.settings = GTA.settings.inspect(text, GTA.app.names);
        document.payloadKind = 'settings';
      } catch (cause) {
        document.warnings.push('The settings payload is not valid JSON: ' + cause.message);
      }
    } else if (asav.kindId === 'profile') {
      document.profile = GTA.profile.inspect(asav.payload);
      document.payloadKind = 'profile';
    } else if (asav.kindId === 'story') {
      document.story = GTA.storySlot.inspect(asav.payload);
      document.payloadKind = 'story';
    } else {
      document.payloadKind = 'unknown';
      document.warnings.push('Unknown ASAV block kind ' + asav.kind + '.');
    }
    return document;
  }

  GTA.saveTree = { groupContainers, loadContainer };
})(window.GTA);
