export type AppConfig = {
    apiPrefix: string
    authenticatedEntryPath: string
    unAuthenticatedEntryPath: string
    tourPath: string
    locale: string
    enableMock: boolean
}

// Адрес API берётся из VITE_API_URL. Если переменная не задана — остаётся
// прежний боевой адрес, поэтому поведение продакшена не меняется.
const rawApiUrl = import.meta.env.VITE_API_URL || 'https://api.timur-fayz.uz'
const apiPrefix = rawApiUrl.endsWith('/') ? rawApiUrl : `${rawApiUrl}/`

const appConfig: AppConfig = {
    apiPrefix,
    authenticatedEntryPath: '/home',
    unAuthenticatedEntryPath: '/sign-in',
    tourPath: '/',
    locale: 'ru',
    // Мок-сервер (MirageJS) перехватывал ВСЕ запросы в dev-режиме — реальный
    // бэкенд был недоступен локально. В prod-сборке мок и так отключён.
    enableMock: false,
}

export default appConfig
