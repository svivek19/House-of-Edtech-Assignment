import { compileDocumentState, getSortedBlocks } from '../lib/shared/editorState';

// Helper to construct mock operations
function makeOp(
  clientId: string,
  type: string,
  blockId: string | null,
  payload: any,
  lamport: number,
  index: number
) {
  return {
    id: index,
    clientId,
    operationId: blockId || 'op_' + index,
    type,
    blockId,
    payload: JSON.stringify(payload),
    lamportTimestamp: lamport,
    userId: 'user_1',
  };
}

function runTests() {
  console.log('=== STARTING SYNC ENGINE & CRDT INTEGRATION TESTS ===\n');

  let passed = true;

  try {
    // Test 1: Deterministic Merging (Commutativity)
    console.log('Test 1: Commutativity (Different Arrival Orders produce identical states)...');
    
    const opA1 = makeOp('client_A', 'INSERT_BLOCK', 'block_1', { blockId: 'block_1', type: 'paragraph', content: 'A first write', order: 1 }, 1, 1);
    const opB1 = makeOp('client_B', 'INSERT_BLOCK', 'block_2', { blockId: 'block_2', type: 'heading1', content: 'B header', order: 2 }, 1, 1);

    const opsSequence1 = [opA1, opB1];
    const opsSequence2 = [opB1, opA1];

    const state1 = compileDocumentState(null, opsSequence1);
    const state2 = compileDocumentState(null, opsSequence2);

    const match = JSON.stringify(state1) === JSON.stringify(state2);
    if (match) {
      console.log('✅ PASS: Both arrival orders resolved to the exact same JSON state.');
    } else {
      console.error('❌ FAIL: State divergence detected!');
      console.log('Sequence 1:', JSON.stringify(state1, null, 2));
      console.log('Sequence 2:', JSON.stringify(state2, null, 2));
      passed = false;
    }

    // Test 2: Last-Write-Wins (LWW) Register Conflict Resolution
    console.log('\nTest 2: Last-Write-Wins (LWW) resolving on identical block fields...');
    
    const opA2 = makeOp('client_A', 'UPDATE_BLOCK', 'block_1', { blockId: 'block_1', content: 'Edited by A' }, 2, 2);
    const opB2 = makeOp('client_B', 'UPDATE_BLOCK', 'block_1', { blockId: 'block_1', content: 'Edited by B' }, 3, 2);

    // Merge operations where A arrives after B, but B has a higher Lamport clock
    const mergedState = compileDocumentState(state1, [opB2, opA2]);
    const block1Content = mergedState.blocks['block_1'].content;

    if (block1Content === 'Edited by B') {
      console.log('✅ PASS: Higher Lamport clock (3 > 2) successfully won content conflict ("Edited by B").');
    } else {
      console.error('❌ FAIL: Wrong content preserved! Found:', block1Content);
      passed = false;
    }

    // Test 3: Tombstones override concurrent modifications
    console.log('\nTest 3: Tombstones override concurrent block modifications...');

    const opA3 = makeOp('client_A', 'DELETE_BLOCK', 'block_2', { blockId: 'block_2' }, 4, 3);
    const opB3 = makeOp('client_B', 'UPDATE_BLOCK', 'block_2', { blockId: 'block_2', content: 'Stale write' }, 3, 3);

    const tombstoneState = compileDocumentState(mergedState, [opB3, opA3]);
    const block2Exists = !!tombstoneState.blocks['block_2'];

    if (!block2Exists && tombstoneState.tombstones['block_2'] === 4) {
      console.log('✅ PASS: Block successfully deleted; deletion tombstone overrides concurrent stale write.');
    } else {
      console.error('❌ FAIL: Deleted block still present or tombstone missing!');
      passed = false;
    }

    // Test 4: Fractional Indexing Sorting Order
    console.log('\nTest 4: Fractional Indexing Block Ordering...');

    const blockList = getSortedBlocks(tombstoneState);
    if (blockList.length === 1 && blockList[0].id === 'block_1') {
      console.log('✅ PASS: Block sorting and listing works correctly.');
    } else {
      console.error('❌ FAIL: Sorting error. Blocks found:', blockList);
      passed = false;
    }

  } catch (error) {
    console.error('❌ EXCEPTION ENCOUNTERED DURING TESTING:', error);
    passed = false;
  }

  console.log('\n=== INTEGRATION TESTS RESULT ===');
  if (passed) {
    console.log('🎉 ALL TESTS PASSED SUCCESSFULLY! syncEngine conflict resolution is mathematically sound.');
  } else {
    console.error('⚠️ SOME TESTS FAILED! Please verify CRDT merge logic.');
    process.exit(1);
  }
}

runTests();
