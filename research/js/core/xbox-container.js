// SPDX-License-Identifier: Apache-2.0
// Xbox connected storage save layout.
//
//   <root>/<ContainerName~id>/<vN>/manifest
//   <root>/<ContainerName~id>/<vN>/0      "Save Game Data" block
//   <root>/<ContainerName~id>/<vN>/1      "Save Game Header" block
//
// The manifest is a flat list of length prefixed UTF-8 strings. The first entry
// repeats the container name, the second repeats the name stored inside the
// data block and the remaining entries name the blocks in file order.
(function (GTA) {
  'use strict';

  const CONTAINER_PATTERN = /^(.+)~([0-9a-fA-F]{16})$/;

  function parseManifest(data) {
    const names = [];
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let at = 0;
    while (at + 4 <= data.length) {
      const length = view.getUint32(at, true);
      at += 4;
      if (length > data.length - at) {
        const error = new Error('The container manifest declares a name that runs past the end of the file.');
        error.code = 'GTA_MANIFEST_INVALID';
        throw error;
      }
      names.push(GTA.bytes.text(data.subarray(at, at + length)));
      at += length;
    }
    return names;
  }

  // The block names in manifest order, skipping the two container name
  // entries. Files are numbered from zero in that order.
  function blockNames(manifestNames) {
    const names = manifestNames.slice(2);
    return names.length ? names : manifestNames.slice(1);
  }

  function describeContainerName(name) {
    const match = CONTAINER_PATTERN.exec(name);
    if (!match) return { name, base: name, id: null };
    return { name, base: match[1], id: match[2] };
  }

  /**
   * Summarise one container directory.
   * `files` maps a block file name ("0", "1", ...) to its bytes.
   */
  function describeContainer(dirName, version, manifestBytes, files) {
    const manifestNames = parseManifest(manifestBytes);
    const names = blockNames(manifestNames);
    const blocks = [];
    for (const fileName of Object.keys(files).sort()) {
      const data = files[fileName];
      const index = Number(fileName);
      const blockName = names[index] || 'block ' + fileName;
      blocks.push({ fileName, name: blockName, size: data.length, bytes: data });
    }
    const identity = describeContainerName(dirName);
    return {
      dirName,
      version,
      base: identity.base,
      id: identity.id,
      manifestNames,
      blocks,
      // The block that carries the actual content is the one the container
      // calls "Save Game Data".
      dataBlock: blocks.find(block => block.name === 'Save Game Data') || blocks[0] || null,
      headerBlock: blocks.find(block => block.name === 'Save Game Header') || blocks[1] || null
    };
  }

  GTA.xboxContainer = { parseManifest, blockNames, describeContainer, describeContainerName };
})(window.GTA);
