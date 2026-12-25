import React, { useCallback, useEffect, useState } from 'react';
import { Button, InputNumber, Modal, Table, Tag, message } from 'antd';
import dayjs from 'dayjs';
import { usePrivacy } from '@/contexts/PrivacyContext';
import { accountAPI } from '../api';

/**
 * 現金股利：系統依除息日前一天的持股自動試算入帳，
 * 實際入帳金額（扣補充保費後）和試算不同時，可在這裡改。
 */
const DividendSection = ({ onChanged }) => {
  const { mask } = usePrivacy();
  const [data, setData] = useState({ total: 0, items: [] });
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(null);
  const [value, setValue] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await accountAPI.getDividends());
    } catch (error) {
      message.error(error.msg || '取得股利資料失敗');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const save = async (amount) => {
    setSaving(true);
    try {
      await accountAPI.setDividendAmount({ symbol: editing.symbol, exDate: editing.exDate, amount });
      message.success(amount === null ? '已恢復系統試算金額' : '已更新入帳金額');
      setEditing(null);
      await load();
      onChanged?.();
    } catch (error) {
      message.error(error.msg || '更新失敗');
    } finally {
      setSaving(false);
    }
  };

  const columns = [
    { title: '除息日', dataIndex: 'exDate', render: (d) => dayjs(d).format('YYYY-MM-DD') },
    { title: '股票', dataIndex: 'symbol' },
    { title: '持股', dataIndex: 'shares', align: 'right', render: (v) => mask(v.toLocaleString()) },
    { title: '每股股利', dataIndex: 'perShare', align: 'right', render: (v) => Number(v.toFixed(4)) },
    {
      title: '入帳金額',
      dataIndex: 'amount',
      align: 'right',
      render: (v, r) => (
        <span>
          NT$ {mask(v.toLocaleString())}{' '}
          {r.overridden && <Tag color="blue">已修改</Tag>}
        </span>
      ),
    },
    {
      title: '',
      key: 'action',
      render: (_, r) => (
        <Button type="link" size="small" onClick={() => { setEditing(r); setValue(r.amount); }}>
          修改
        </Button>
      ),
    },
  ];

  return (
    <div style={{ marginTop: 32 }}>
      <h3 style={{ marginBottom: 4 }}>現金股利</h3>
      <p style={{ color: '#8c8c8c', marginBottom: 12 }}>
        依除息日前一天的持股自動入帳，合計 NT$ {mask(data.total.toLocaleString())}。
        實際入帳金額不同時可修改；配股與減資目前不會自動處理。
      </p>
      <Table
        size="small"
        rowKey={(r) => `${r.symbol}-${r.exDate}`}
        columns={columns}
        dataSource={data.items}
        loading={loading}
        pagination={false}
        locale={{ emptyText: '目前沒有持股領到現金股利' }}
      />
      <Modal
        open={!!editing}
        title={editing ? `${editing.symbol} ${dayjs(editing.exDate).format('YYYY-MM-DD')} 股利` : ''}
        onCancel={() => setEditing(null)}
        footer={[
          <Button key="reset" disabled={!editing?.overridden} loading={saving} onClick={() => save(null)}>
            恢復試算值
          </Button>,
          <Button key="ok" type="primary" loading={saving} disabled={value == null} onClick={() => save(value)}>
            儲存
          </Button>,
        ]}
      >
        {editing && (
          <>
            <p style={{ color: '#8c8c8c' }}>
              系統試算：{editing.shares.toLocaleString()} 股 × {Number(editing.perShare.toFixed(4))} = NT$ {editing.expected.toLocaleString()}。填 0 代表不入帳。
            </p>
            <InputNumber
              style={{ width: '100%' }}
              min={0}
              precision={0}
              value={value}
              onChange={setValue}
              addonBefore="實際入帳 NT$"
            />
          </>
        )}
      </Modal>
    </div>
  );
};

export default DividendSection;
