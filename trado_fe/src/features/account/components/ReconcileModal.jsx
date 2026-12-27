import React, { useState } from 'react';
import { Alert, Button, InputNumber, Modal, Table, Tag, message } from 'antd';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { accountAPI } from '../api';

const STATUS = {
  match: { text: '一致', color: 'green' },
  system_more: { text: '系統較多', color: 'orange' },
  broker_more: { text: '系統較少', color: 'orange' },
  system_only: { text: '只有系統有', color: 'red' },
  broker_only: { text: '只有券商有', color: 'red' },
};

/** 每行「代號 股數」，分隔可為空白、逗號或 Tab；空單股數請填負數 */
const parseHoldings = (text) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [symbol, shares] = line.split(/[\s,，\t]+/);
      return { symbol, shares: Number(String(shares ?? '').replace(/,/g, '')) };
    });

const ReconcileModal = ({ open, onClose, onConfirmed }) => {
  const { mask } = usePrivacy();
  const [text, setText] = useState('');
  const [cash, setCash] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);

  const payload = () => ({ holdings: parseHoldings(text), cash });

  const compare = async () => {
    setLoading(true);
    try {
      setResult(await accountAPI.compareHoldings(payload()));
    } catch (error) {
      message.error(error.msg || '比對失敗，請檢查格式');
    } finally {
      setLoading(false);
    }
  };

  const confirm = async () => {
    setLoading(true);
    try {
      await accountAPI.confirmReconciliation(payload());
      message.success('已標記為已對帳');
      onConfirmed?.();
      onClose();
    } catch (error) {
      message.error(error.msg || '標記失敗');
    } finally {
      setLoading(false);
    }
  };

  const columns = [
    { title: '股票', dataIndex: 'symbol' },
    { title: '系統', dataIndex: 'system', align: 'right', render: (v) => mask(v.toLocaleString()) },
    { title: '券商', dataIndex: 'broker', align: 'right', render: (v) => mask(v.toLocaleString()) },
    { title: '狀態', dataIndex: 'status', render: (s) => <Tag color={STATUS[s].color}>{STATUS[s].text}</Tag> },
    { title: '建議', dataIndex: 'suggestion', render: (v) => v || '-' },
  ];

  return (
    <Modal
      open={open}
      title="持倉對帳"
      width={720}
      onCancel={onClose}
      footer={[
        <Button key="cmp" loading={loading} disabled={!text.trim()} onClick={compare}>比對</Button>,
        <Button key="ok" type="primary" loading={loading} disabled={!result?.allMatch} onClick={confirm}>
          標記已對帳
        </Button>,
      ]}
    >
      <p style={{ color: '#8c8c8c' }}>
        貼上券商庫存，每行一檔：<b>代號 股數</b>（空單股數填負數）。比對不會改動任何資料，全部一致後才能標記已對帳。
      </p>
      <textarea
        value={text}
        onChange={(e) => { setText(e.target.value); setResult(null); }}
        rows={7}
        placeholder={'2330 450\n2317 1000'}
        style={{ width: '100%', fontFamily: 'monospace', padding: 8, borderRadius: 4, border: '1px solid #d9d9d9' }}
      />
      <div style={{ margin: '12px 0' }}>
        <InputNumber
          style={{ width: '100%' }}
          min={0}
          precision={0}
          value={cash}
          onChange={(v) => { setCash(v); setResult(null); }}
          addonBefore="券商現金餘額 NT$（選填）"
        />
      </div>
      {result && (
        <>
          {result.allMatch ? (
            <Alert type="success" showIcon message="持股與現金都和券商一致" style={{ marginBottom: 12 }} />
          ) : (
            <Alert type="warning" showIcon message="有差異，請先補登交易或校準現金後再比對一次" style={{ marginBottom: 12 }} />
          )}
          <Table size="small" rowKey="symbol" columns={columns} dataSource={result.items} pagination={false} />
          {result.cash && (
            <p style={{ marginTop: 12 }}>
              現金：系統 NT$ {mask(result.cash.system.toLocaleString())}，券商 NT$ {mask(result.cash.broker.toLocaleString())}
              {result.cash.status === 'match' ? ' ✓ 一致' : `（差 ${mask(result.cash.diff.toLocaleString())}）— ${result.cash.suggestion}`}
            </p>
          )}
        </>
      )}
    </Modal>
  );
};

export default ReconcileModal;
