const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Asset = require('../models/Asset');
const { nextAssetTag } = require('../utils/assetTag');

test('asset tag sequence is based on the largest numeric tag, scoped to institution', async () => {
  const originalAggregate = Asset.aggregate;
  const institutionId = new mongoose.Types.ObjectId();
  let pipeline;
  Asset.aggregate = async (value) => {
    pipeline = value;
    return [{ numericSuffix: 1000000 }];
  };

  try {
    assert.equal(await nextAssetTag({ institutionId: institutionId.toString() }), 'AST-1000001');
  } finally {
    Asset.aggregate = originalAggregate;
  }

  assert.deepEqual(pipeline[0], {
    $match: { assetTag: /^AST-\d+$/, institution: institutionId },
  });
  assert.deepEqual(pipeline.at(-1), { $limit: 1 });
});
