'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Copy } from 'lucide-react';
import { useLoginModalTrigger } from '@/hooks/useLoginModal';
import {
  AccountRequirementsConfigKey,
  useAccountRequirements,
} from '@/components/toolbox/hooks/useAccountRequirements';
import { useWalletSwitch } from '@/components/toolbox/hooks/useWalletSwitch';
import { generateReverseProxyCommand } from '@/components/toolbox/components/ReverseProxySetup';
import { validateNodeCredentials } from '@/components/toolbox/components/ValidatorListInput/nodeCredentials';
import {
  generateAllConfigCommands,
  generateChainConfig,
  generateDockerCommand,
  generateNodeConfig,
  l1StorageTileText,
} from '@/components/toolbox/console/layer-1/nodeConfig';
import { formatPreflightError, preflightRpc } from '@/components/toolbox/lib/rpcPreflight';
import { buildNodeRpcUrl } from '@/components/toolbox/lib/rpcUrl';
import {
  newValidator,
  nodeSettingsFor,
  stageDone,
  type NodeSettings,
} from '@/components/toolbox/stores/createL1RunStore';
import { SUBNET_EVM_VM_ID } from '@/constants/console';
import { STAGE_NAME, stagesOf, stepsOf, type Step } from './model';
import {
  Act,
  Back,
  Button,
  CopyRow,
  Field,
  Mark,
  Note,
  Row,
  Segments,
  TextAction,
  Toggle,
  Wide,
  type MarkState,
} from '@/components/console/room/parts';
import { StepList } from './StageScreen';
import { isRunning, useRunner } from './runner';
import { FLOW, type RoomState } from './useRoom';
import { l1Entry, listL1, useStageRunner } from './useStageRunner';
import s from '@/components/console/room/room.module.css';

const NODE_ID_REQUEST = `curl -s -X POST localhost:9650/ext/info \\
  -H 'content-type:application/json' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"info.getNodeID"}'`;

/** Everything the server runs: the two config files, then the node. */
export function nodeScript(room: Pick<RoomState, 'run' | 'isTestnet'>): string {
  const { run, isTestnet } = room;
  const { node } = run;
  const subnetId = run.steps.subnet?.output ?? '';
  const chainId = run.steps.chain?.output ?? '';
  const networkId = isTestnet ? 5 : 1;
  const chainConfig = {
    ...generateChainConfig(node.role, node.debugTrace, node.adminApi, node.pruning, node.logLevel, node.minDelayTarget),
    ...(node.stateSync && { 'state-sync-enabled': true }),
    ...(node.role === 'validator' && !node.txIndex && { 'skip-tx-indexing': true }),
    ...(node.role !== 'validator' && { 'skip-tx-indexing': !node.txIndex }),
  };
  const files = generateAllConfigCommands(
    subnetId,
    chainId,
    generateNodeConfig(subnetId, node.role, networkId),
    chainConfig,
    run.genesis.vmId,
  );
  return `${files}\n\n# Start the node\n${generateDockerCommand(subnetId, chainId, chainConfig, node.role, networkId, run.genesis.vmId)}`;
}

/** Reads the reply of info.getNodeID. */
function readNodeReply(text: string) {
  try {
    const reply = JSON.parse(text) as {
      result?: { nodeID?: string; nodePOP?: { publicKey?: string; proofOfPossession?: string } };
    };
    const { nodeID = '', nodePOP } = reply.result ?? (reply as NonNullable<typeof reply.result>);
    return validateNodeCredentials({
      nodeID,
      publicKey: nodePOP?.publicKey ?? '',
      proofOfPossession: nodePOP?.proofOfPossession ?? '',
    });
  } catch {
    return { ok: false as const, error: 'This is not the JSON reply of the node. Copy the full reply.' };
  }
}

function Settings({ room }: { room: RoomState }) {
  const { run, isTestnet } = room;
  const { node } = run;
  const set = (patch: Partial<NodeSettings>) => run.patch({ node: { ...node, ...patch } });
  return (
    <div>
      <Segments<NodeSettings['role']>
        label="Role"
        value={node.role}
        onChange={(role) => run.patch({ node: nodeSettingsFor(role, isTestnet) })}
        options={[
          { value: 'validator', label: 'Validator' },
          { value: 'rpc', label: 'RPC' },
          { value: 'archival', label: isTestnet ? 'Both' : 'Archive' },
        ]}
      />
      {node.role === 'archival' && isTestnet && (
        <p className={s.hint}>Validator and RPC on one node. It keeps all state. For testnet only.</p>
      )}
      <div className={`${s.half} ${s.gap}`}>
        <Field label="Log level" value={node.logLevel} onChange={(logLevel) => set({ logLevel: logLevel.trim() })} />
        <Field
          label="Min block delay (ms)"
          numeric
          value={node.minDelayTarget}
          onChange={(v) => set({ minDelayTarget: Math.round(Number(v)) })}
        />
      </div>
      <div className={s.rows}>
        <Toggle
          label="Pruning"
          hint="Deletes old state to save disk."
          on={node.pruning}
          onChange={(pruning) => set({ pruning })}
        />
        <Toggle
          label="State sync"
          hint="Starts from a snapshot, not from block 0."
          on={node.stateSync}
          onChange={(stateSync) => set({ stateSync })}
        />
        <Toggle
          label="Debug and trace APIs"
          hint="For explorers and debugging."
          on={node.debugTrace}
          lock={node.role === 'validator' ? 'Off, because a validator does not serve them.' : null}
          onChange={(debugTrace) => set({ debugTrace })}
        />
        <Toggle
          label="Transaction index"
          hint="Finds transactions by hash."
          on={node.txIndex}
          onChange={(txIndex) => set({ txIndex })}
        />
        <Toggle
          label="Admin API"
          hint="Turn on only behind a firewall."
          on={node.adminApi}
          onChange={(adminApi) => set({ adminApi })}
        />
      </div>
      <p className={s.hint}>
        Cache, gossip and metrics settings are in the{' '}
        <TextAction href="/console/layer-1/l1-node-setup">Node Setup tool</TextAction>.
      </p>
    </div>
  );
}

export function DockerNodes({ room }: { room: RoomState }) {
  const { run, isTestnet } = room;
  const router = useRouter();
  const { safelySwitchOrAdd } = useWalletSwitch();
  const { node, validators } = run;
  // The wallet must reach the L1 when a stage has transactions on it, or when this node is there to serve RPC
  const needsAddress = node.role !== 'validator' || run.choices.vmLocation === 'l1';
  const [copied, setCopied] = useState(false);
  const [adding, setAdding] = useState(false);
  const [settings, setSettings] = useState(false);
  const [reply, setReply] = useState('');
  const [byHand, setByHand] = useState(false);
  const [hand, setHand] = useState({ nodeID: '', publicKey: '', proofOfPossession: '' });
  const [where, setWhere] = useState<'remote' | 'local'>('remote');
  const [host, setHost] = useState('');
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const registered = stageDone(run, 'register');
  const at = adding ? 1 : validators.length === 0 ? (copied ? 1 : 0) : needsAddress && !run.rpcUrl ? 2 : 3;
  const mark = (step: number): MarkState => (at > step ? 'done' : at === step ? (problem ? 'error' : 'now') : 'later');
  const script = registered ? nodeScript(room) : '';
  const blockchainId = run.steps.chain?.output ?? '';
  const typedUrl = /^https?:\/\//.test(host.trim()) ? host.trim() : null;
  const url = typedUrl ?? buildNodeRpcUrl({ location: where, domain: host, blockchainId });
  const after = stagesOf(run.choices)[3];

  const addNode = () => {
    const read = byHand ? validateNodeCredentials(hand) : readNodeReply(reply);
    if (!read.ok) return setProblem(read.error);
    if (validators.some((v) => v.nodeID === read.value.nodeID)) return setProblem('This node is already in the list.');
    setProblem(null);
    setAdding(false);
    setReply('');
    setHand({ nodeID: '', publicKey: '', proofOfPossession: '' });
    run.patch({ validators: [...validators, newValidator(read.value, isTestnet)] });
  };
  const checkAddress = async () => {
    if (!url) return setProblem('Enter a domain or an IP address.');
    setChecking(true);
    const entry = { ...l1Entry(run, isTestnet), rpcUrl: url };
    const reach = await preflightRpc(url, entry.evmChainId, { pageProtocol: window.location.protocol });
    setChecking(false);
    if (!reach.ok) return setProblem(formatPreflightError(reach, url, entry.evmChainId));
    setProblem(null);
    run.patch({ rpcUrl: url });
    listL1(entry);
  };
  const go = () => {
    run.patch({ nodesReady: true });
    router.push(`${FLOW}/${after}`);
  };

  const foot = !registered ? (
    <Act note={<TextAction href={`${FLOW}/register`}>Finish {STAGE_NAME.register} first</TextAction>}>
      <Button disabled>Copy script</Button>
    </Act>
  ) : (
    <>
      {problem && (
        <Note tone="error">
          <p>{problem}</p>
        </Note>
      )}
      {at === 0 && (
        <Act note="Then run it on your server.">
          <Button
            icon={<Copy className="h-4 w-4" />}
            onClick={() => navigator.clipboard.writeText(script).then(() => setCopied(true))}
          >
            Copy script
          </Button>
        </Act>
      )}
      {at === 1 && (
        <Act
          note={
            (copied || adding) && (
              <TextAction onClick={() => (setCopied(false), setAdding(false), setProblem(null))}>
                {adding ? 'Cancel' : 'See the script'}
              </TextAction>
            )
          }
        >
          <Button onClick={addNode} disabled={byHand ? !hand.nodeID : !reply.trim()}>
            Add node
          </Button>
        </Act>
      )}
      {at === 2 && (
        <Act note="Your L1 then appears in the console's chain list.">
          <Button onClick={checkAddress} disabled={checking || (where === 'remote' && !host.trim())}>
            {checking ? 'Checking' : 'Check the address'}
          </Button>
        </Act>
      )}
      {at === 3 && (
        <Act note={`Next: ${STAGE_NAME[after]}`}>
          <Button onClick={go}>Continue</Button>
        </Act>
      )}
    </>
  );

  return (
    <Wide
      title={at === 3 ? 'Your node is ready' : 'Run a node'}
      lead={`It becomes the first validator of ${run.name.trim()}.`}
      foot={foot}
      back={<Back href={`${FLOW}/register`} />}
    >
      <div className={s.step} data-s={mark(0)}>
        <Mark state={mark(0)} />
        <div>
          <h3>Run this on your server</h3>
          {at === 0 && registered && (
            <>
              <p className={s.mut}>
                Linux with Docker, 4 vCPU, 8 GB RAM,{' '}
                {l1StorageTileText(node.role, isTestnet).replace(/^~| (Fuji|Mainnet)$/g, '')} disk. Open port 9651
                {node.role === 'validator' ? '' : ', 80 and 443'}.
              </p>
              <pre className={s.code} style={{ maxHeight: 150 }}>
                {script}
              </pre>
              <p className="flex flex-wrap gap-x-5">
                <TextAction onClick={() => setSettings(!settings)}>
                  {settings ? 'Hide settings' : 'Node settings'}
                </TextAction>
                <TextAction href="https://docs.docker.com/engine/install/">Install Docker</TextAction>
                <TextAction onClick={() => setCopied(true)}>My node already runs</TextAction>
              </p>
              {settings && <Settings room={room} />}
            </>
          )}
        </div>
      </div>
      <div className={s.step} data-s={mark(1)}>
        <Mark state={mark(1)} />
        <div>
          <h3>Identify the node</h3>
          {validators.map((v) => (
            <p key={v.nodeID} className={`${s.mono} ${s.mut} break-all`}>
              {v.nodeID}
            </p>
          ))}
          {at === 1 && !byHand && (
            <>
              <p className={s.mut}>Run this on the server, then paste the reply.</p>
              <pre className={s.code}>{NODE_ID_REQUEST}</pre>
              <textarea
                className={s.input}
                aria-label="Reply from the node"
                placeholder='{"result":{"nodeID":"NodeID-…","nodePOP":{…}}}'
                value={reply}
                spellCheck={false}
                aria-invalid={Boolean(problem)}
                onChange={(e) => {
                  setReply(e.target.value);
                  setProblem(null);
                }}
              />
              <p>
                <TextAction onClick={() => setByHand(true)}>Enter by hand</TextAction>
              </p>
            </>
          )}
          {at === 1 && byHand && (
            <>
              <Field label="NodeID" mono value={hand.nodeID} onChange={(nodeID) => setHand({ ...hand, nodeID })} />
              <Field
                label="BLS public key"
                mono
                value={hand.publicKey}
                onChange={(publicKey) => setHand({ ...hand, publicKey })}
              />
              <Field
                label="BLS proof of possession"
                mono
                value={hand.proofOfPossession}
                onChange={(proofOfPossession) => setHand({ ...hand, proofOfPossession })}
              />
              <p>
                <TextAction onClick={() => setByHand(false)}>Paste the reply instead</TextAction>
              </p>
            </>
          )}
          {at > 1 && !run.steps.convert && (
            <>
              {!isTestnet && (
                <p className={s.mut}>Back up ~/.avalanchego/staking now. Without these keys the validator is lost.</p>
              )}
              <p>
                <TextAction onClick={() => (setAdding(true), setProblem(null))}>Add another node</TextAction>
              </p>
            </>
          )}
        </div>
      </div>
      {needsAddress && (
        <div className={s.step} data-s={mark(2)}>
          <Mark state={mark(2)} />
          <div>
            <h3>Give it an HTTPS address</h3>
            {at === 2 && (
              <>
                <p className={s.mut}>
                  {node.role === 'validator'
                    ? 'Your wallet needs an RPC address of the L1. A validator does not serve one, so enter the address of a second node with the RPC role.'
                    : 'Your wallet needs one to reach the L1.'}
                </p>
                <Segments
                  label="Where the node runs"
                  hideLabel
                  value={where}
                  onChange={(v) => {
                    setWhere(v);
                    setProblem(null);
                  }}
                  options={[
                    { value: 'remote', label: 'On a server' },
                    { value: 'local', label: 'On this computer' },
                  ]}
                />
                {where === 'local' ? (
                  <p className={s.hint}>No proxy needed. Your wallet can use localhost.</p>
                ) : (
                  <>
                    <Field
                      label="Domain, IP address or RPC URL"
                      mono
                      value={host}
                      placeholder="203.0.113.7"
                      onChange={(v) => {
                        setHost(v);
                        setProblem(null);
                      }}
                    />
                    {host.trim() && !typedUrl && (
                      <>
                        <p className={s.mut}>Run this on the server. It gets a certificate and forwards to the node.</p>
                        <pre className={s.code} style={{ maxHeight: 130 }}>
                          {generateReverseProxyCommand(host.trim())}
                        </pre>
                      </>
                    )}
                  </>
                )}
              </>
            )}
            {run.rpcUrl && (
              <>
                <p className={`${s.mono} ${s.mut} break-all`}>{run.rpcUrl}</p>
                <p className="flex flex-wrap gap-x-5">
                  <TextAction onClick={() => void safelySwitchOrAdd(l1Entry(run, isTestnet))}>Add to wallet</TextAction>
                  <TextAction onClick={() => run.patch({ rpcUrl: '', nodesReady: false })}>Change it</TextAction>
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </Wide>
  );
}

export function HostedNodes({ room, onExplain }: { room: RoomState; onExplain: (step: Step) => void }) {
  const { run, isTestnet } = room;
  const router = useRouter();
  const runner = useRunner();
  const { runStage } = useStageRunner();
  const { safelySwitchOrAdd } = useWalletSwitch();
  const { openLoginModal } = useLoginModalTrigger();
  const signedIn = useAccountRequirements(AccountRequirementsConfigKey.UserLoggedIn).allRequirementsMet;
  const steps = stepsOf('nodes', run.choices);
  const registered = stageDone(run, 'register');
  const ready = run.steps.node?.status === 'done';
  const after = stagesOf(run.choices)[3];
  const phase = runner.stage === 'nodes' ? runner.phase : 'idle';
  const wrongVm = run.genesis.vmId !== SUBNET_EVM_VM_ID;

  const foot = !registered ? (
    <Act note={<TextAction href={`${FLOW}/register`}>Finish {STAGE_NAME.register} first</TextAction>}>
      <Button disabled>Start a node</Button>
    </Act>
  ) : ready ? (
    <Act note={`Next: ${STAGE_NAME[after]}`}>
      <Button
        onClick={() => {
          run.patch({ nodesReady: true });
          router.push(`${FLOW}/${after}`);
        }}
      >
        Continue
      </Button>
    </Act>
  ) : wrongVm ? (
    <Note>
      <p>
        Hosted nodes run Subnet-EVM only. <TextAction href={`${FLOW}/design`}>Choose your servers</TextAction> for a
        custom virtual machine.
      </p>
    </Note>
  ) : (
    <>
      {phase === 'error' && runner.problem && (
        <Note tone="error">
          <p>{runner.problem.message}</p>
          <p>
            <TextAction href="/console/testnet-infra/nodes">See your hosted nodes</TextAction>
          </p>
        </Note>
      )}
      <Act note={signedIn ? 'No signature' : 'Your Builder Hub account keeps the node.'}>
        {signedIn ? (
          <Button onClick={() => void runStage('nodes')} disabled={isRunning(runner.phase)}>
            {isRunning(phase) ? 'Starting' : phase === 'error' ? 'Try again' : 'Start a node'}
          </Button>
        ) : (
          <Button onClick={openLoginModal}>Sign in</Button>
        )}
      </Act>
    </>
  );
  return (
    <Wide
      title={ready ? 'Your node is ready' : 'Start a node'}
      lead={`We host it on Fuji. It becomes the first validator of ${run.name.trim()}.`}
      foot={foot}
      back={<Back href={`${FLOW}/register`} />}
    >
      <StepList steps={steps} room={room} onExplain={onExplain} />
      {ready && run.rpcUrl && (
        <>
          <CopyRow label="RPC URL" value={run.rpcUrl} />
          {run.nodeExpiresAt && (
            <Row label="Stops on">
              {new Date(run.nodeExpiresAt).toLocaleString('en-GB', {
                day: 'numeric',
                month: 'long',
                hour: '2-digit',
                minute: '2-digit',
                timeZone: 'UTC',
              })}{' '}
              UTC
            </Row>
          )}
          <div className={s.alt}>
            <TextAction onClick={() => void safelySwitchOrAdd(l1Entry(run, isTestnet))}>Add to wallet</TextAction>
          </div>
        </>
      )}
    </Wide>
  );
}
