<?php
/**
 * Plugin Name: Pencil forms
 * Description: Embed a published Pencil form with the pencil shortcode.
 * Version: 0.1.0
 * License: MIT
 */

if (!defined('ABSPATH')) {
    exit;
}

/** Only the site administrator's configured installation may supply scripts. */
function pencil_shortcode($attributes) {
    $invalid = '<p role="status">Pencil form unavailable. Check the shortcode configuration.</p>';
    if (!is_array($attributes) || !isset($attributes['flow']) || !is_string($attributes['flow']) ||
        strlen($attributes['flow']) > 120 ||
        !preg_match('/\A[a-z0-9]+(?:-[a-z0-9]+)*\z/', $attributes['flow']) ||
        !defined('PENCIL_INSTALLATION_URL') || !is_string(PENCIL_INSTALLATION_URL)) {
        return $invalid;
    }

    $options = array();
    $reserved = array('forward', 'ga4', 'mode', 'trigger', 'delay', 'scroll', 'cap', 'label', 'target');
    foreach ($attributes as $name => $value) {
        if ($name === 'flow') {
            continue;
        }
        if (!is_string($value)) {
            return $invalid;
        }
        if ($name === 'forward' && preg_match('/\A\s*[a-z][a-z0-9_]{0,63}(?:\s*,\s*[a-z][a-z0-9_]{0,63})*\s*\z/', $value)) {
            $options['forward'] = $value;
        } elseif ($name === 'ga4' && $value === 'cookie') {
            $options['ga4'] = $value;
        } elseif ($name === 'mode' && in_array($value, array('inline', 'full-page', 'popup', 'popover', 'slider', 'side-tab'), true)) {
            $options['mode'] = $value;
        } elseif (preg_match('/\Afixed_([a-z][a-z0-9_]{0,63})\z/', (string) $name, $matches)) {
            $field = $matches[1];
            $options[in_array($field, $reserved, true) ? 'fixed-' . $field : $field] = $value;
        } else {
            return $invalid;
        }
    }

    $url = wp_parse_url(PENCIL_INSTALLATION_URL);
    $local = isset($url['host']) && in_array($url['host'], array('localhost', '127.0.0.1', '[::1]'), true);
    if (!$url || empty($url['host']) || !isset($url['scheme']) ||
        ($url['scheme'] !== 'https' && !($local && $url['scheme'] === 'http')) ||
        isset($url['user']) || isset($url['pass']) || isset($url['query']) || isset($url['fragment']) ||
        (isset($url['path']) && $url['path'] !== '' && $url['path'] !== '/') ||
        !filter_var(PENCIL_INSTALLATION_URL, FILTER_VALIDATE_URL)) {
        return '<p role="status">Pencil form unavailable. Check the installation URL.</p>';
    }

    $source = rtrim(PENCIL_INSTALLATION_URL, '/') . '/embed.js?flow=' . rawurlencode($attributes['flow']);
    $script = '<script async src="' . esc_url($source) . '" referrerpolicy="origin"';
    foreach ($options as $name => $value) {
        $script .= ' data-pencil-' . $name . '="' . esc_attr($value) . '"';
    }
    return $script . '></script>';
}

add_shortcode('pencil', 'pencil_shortcode');
