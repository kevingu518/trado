import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'

/**
 * 金額遮罩（隱私模式）
 *
 * 只是「螢幕隱私」：資料照常送到前端，僅在顯示時遮住。
 * 遮住金額、股數、成本價、停損價、成交價；百分比、比率、收盤價照常顯示。
 * 輸入框與表單不遮，計算與送出不受影響。
 */
export const MASK = '••••'

const STORAGE_KEY = 'trado-privacy-mask'

const PrivacyContext = createContext({ masked: false, toggle: () => {}, mask: (v) => v })

export const PrivacyProvider = ({ children }) => {
  const [masked, setMasked] = useState(() => localStorage.getItem(STORAGE_KEY) === '1')

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, masked ? '1' : '0')
  }, [masked])

  const toggle = useCallback(() => setMasked((v) => !v), [])

  // 固定長度：遮罩後不能從位數看出量級
  const mask = useCallback((v) => (masked ? MASK : v), [masked])

  const value = useMemo(() => ({ masked, toggle, mask }), [masked, toggle, mask])

  return <PrivacyContext.Provider value={value}>{children}</PrivacyContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export const usePrivacy = () => useContext(PrivacyContext)
