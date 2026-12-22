import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, Menu, X } from 'lucide-react';
import { BrickButton, BrickCategoryButton, type BrickTone } from './brick-system';
import {
  FRAME_CATALOG_UPDATED_EVENT,
  FRAME_MANIFEST,
  getCategoryTree,
} from '../features/frames/manifest';
import { getCategoryLabel, id } from '../i18n';

const CATEGORY_TONES: Record<string, BrickTone> = {
  'K-Pop': 'purple',
  Character: 'red',
  Graduation: 'blue',
  Polkadots: 'orange',
  Basic: 'green',
};

const SUBCATEGORY_TONE_CYCLE: BrickTone[] = ['yellow', 'orange', 'purple', 'green', 'red', 'blue'];

/**
 * V3 Hierarchical BrickNav:
 * - 4 main 2×4 LEGO navigation bricks: CEKREKLABS, BINGKAI, CARA PAKAI, KATEGORI
 * - Interactive 2-column Brick Mega Menu on desktop (Left: main categories, Right: subcategories)
 * - Expandable brick accordion on mobile
 * - Dynamic categories/subcategories driven directly from src/data/frames.json
 */
export const Navbar: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const headerRef = useRef<HTMLElement>(null);

  const [megaOpen, setMegaOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [categoryTree, setCategoryTree] = useState(() => getCategoryTree(FRAME_MANIFEST));
  const urlCategory = searchParams.get('category');
  const urlSubcategory = searchParams.get('subcategory');

  const [activeMainCat, setActiveMainCat] = useState<string>(
    () => urlCategory || categoryTree[0]?.name || 'K-Pop',
  );
  const [mobileExpandedCat, setMobileExpandedCat] = useState<string | null>(
    () => urlCategory || null,
  );

  useEffect(() => {
    const handleCatalogUpdate = () => setCategoryTree(getCategoryTree(FRAME_MANIFEST));
    window.addEventListener(FRAME_CATALOG_UPDATED_EVENT, handleCatalogUpdate);
    return () => window.removeEventListener(FRAME_CATALOG_UPDATED_EVENT, handleCatalogUpdate);
  }, []);

  // Sync active mega-menu tab with URL category when opening
  useEffect(() => {
    if (urlCategory && categoryTree.some((c) => c.name === urlCategory)) {
      setActiveMainCat(urlCategory);
    } else if (!categoryTree.some((c) => c.name === activeMainCat)) {
      setActiveMainCat(categoryTree[0]?.name || 'Lainnya');
    }
  }, [urlCategory, categoryTree, activeMainCat]);

  // Close mega menu on outside click or Escape key
  useEffect(() => {
    if (!megaOpen && !mobileOpen) return;

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMegaOpen(false);
        setMobileOpen(false);
      }
    };
    const handlePointerDown = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setMegaOpen(false);
      }
    };

    document.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [megaOpen, mobileOpen]);

  const isHowItWorks = location.pathname === '/' && location.hash === '#how-it-works';
  const isHome = location.pathname === '/' && !isHowItWorks;
  const isFrames = location.pathname.startsWith('/frames');

  const activeCategoryNode =
    categoryTree.find((c) => c.name === activeMainCat) ?? categoryTree[0];

  const handleHowItWorks = () => {
    setMegaOpen(false);
    setMobileOpen(false);
    if (location.pathname !== '/') {
      navigate('/#how-it-works');
      setTimeout(() => {
        document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth' });
      }, 100);
    } else {
      navigate('/#how-it-works', { replace: true });
      document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const navigateToCategory = (cat?: string, subcat?: string) => {
    const params = new URLSearchParams();
    if (cat) params.set('category', cat);
    if (subcat) params.set('subcategory', subcat);
    const qs = params.toString();
    setMegaOpen(false);
    setMobileOpen(false);
    navigate(qs ? `/frames?${qs}` : '/frames');
  };

  return (
    <header
      ref={headerRef}
      className="pointer-events-none sticky top-0 z-40 w-full bg-transparent px-4 py-3 sm:px-8"
    >
      <nav
        aria-label={id.navbar.ariaPrimary}
        className="pointer-events-auto mx-auto flex max-w-6xl items-center justify-center pr-[196px] sm:pr-[240px] 2xl:pr-0"
      >
        {/* Desktop: 4 Centered Chunky 2×4 Bricks — CEKREKLABS, BINGKAI, CARA PAKAI, KATEGORI */}
        <div className="mx-auto hidden w-full max-w-4xl grid-cols-4 gap-5 md:grid lg:gap-6">
          <BrickButton
            label={id.navbar.brand}
            color="yellow"
            selectable
            studCount={4}
            studRows={2}
            size="sm"
            selected={isHome && !megaOpen}
            onClick={() => {
              setMegaOpen(false);
              navigate('/');
            }}
            className="w-full"
          />
          <BrickButton
            label={id.navbar.frames}
            color="red"
            selectable
            studCount={4}
            studRows={2}
            size="sm"
            selected={isFrames && !urlCategory && !megaOpen}
            onClick={() => navigateToCategory()}
            className="w-full"
          />
          <BrickButton
            label={id.navbar.howItWorks}
            color="blue"
            selectable
            studCount={4}
            studRows={2}
            size="sm"
            selected={isHowItWorks && !megaOpen}
            onClick={handleHowItWorks}
            className="w-full"
          />
          <BrickButton
            label={id.navbar.categories}
            color="green"
            selectable
            studCount={4}
            studRows={2}
            size="sm"
            selected={megaOpen || Boolean(isFrames && urlCategory)}
            ariaLabel={megaOpen ? id.navbar.closeCategoriesAria : id.navbar.openCategoriesAria}
            icon={
              <ChevronDown
                className={`h-4 w-4 transition-transform duration-200 ${megaOpen ? 'rotate-180' : ''
                  }`}
              />
            }
            onClick={() => setMegaOpen((v) => !v)}
            className="w-full"
          />
        </div>

        {/* Mobile: Brand Brick + Categories/Menu Brick (horizontally centered) */}
        <div className="flex w-full items-center justify-center gap-4 md:hidden">
          <BrickButton
            label={id.navbar.brand}
            color="yellow"
            studCount={4}
            studRows={2}
            size="sm"
            selected={isHome}
            onClick={() => {
              setMobileOpen(false);
              navigate('/');
            }}
          />
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-expanded={mobileOpen}
            aria-label={id.navbar.toggleMenuAria}
            style={{
              backgroundColor: '#219B20',
              boxShadow: '3px 5px 8px rgba(5,32,56,0.32)',
            }}
            className="plastic-grain inline-flex h-12 items-center gap-2 px-4 text-xs font-extrabold uppercase tracking-wider text-[#FFF9EB]"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            <span>{id.navbar.menu}</span>
          </button>
        </div>
      </nav>

      {/* DESKTOP 2-COLUMN INTERACTIVE BRICK MEGA MENU */}
      {megaOpen && (
        <div
          role="dialog"
          aria-label={id.navbar.megaMenuAria}
          className="pointer-events-auto preview-swap-in mx-auto mt-4 hidden max-w-6xl md:block"
        >
          <div
            style={{
              backgroundColor: '#066296',
              boxShadow:
                'inset 2px 2px 0 rgba(135,206,255,0.28), inset -2px -3px 0 rgba(3,48,82,0.65), 0 20px 38px rgba(4,28,52,0.44)',
            }}
            className="plastic-grain grid grid-cols-12 gap-8 p-6"
          >
            {/* LEFT COLUMN: Main Category Bricks */}
            <div className="col-span-5 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-widest text-[#FFE673]">
                  {id.navbar.mainCategories}
                </span>
                <span className="text-xs font-bold text-[#CBE6FA]">
                  {id.navbar.framesCount(FRAME_MANIFEST.length)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <BrickCategoryButton
                  label={id.navbar.allCount(FRAME_MANIFEST.length)}
                  color="yellow"
                  active={!urlCategory && activeMainCat === 'All'}
                  onClick={() => navigateToCategory()}
                  className="w-full"
                />
                {categoryTree.map((cat) => (
                  <BrickCategoryButton
                    key={cat.name}
                    label={`${getCategoryLabel(cat.name)} (${cat.count})`}
                    color={CATEGORY_TONES[cat.name] ?? 'blue'}
                    active={activeMainCat === cat.name}
                    onClick={() => setActiveMainCat(cat.name)}
                    className="w-full"
                  />
                ))}
              </div>
            </div>

            {/* RIGHT COLUMN: Subcategory Bricks for Selected Main Category */}
            <div className="col-span-7 flex flex-col gap-4 border-l border-[#FFF9EB]/15 pl-8">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <span className="text-xs font-extrabold uppercase tracking-widest text-[#FFE673]">
                    {id.navbar.subcategoriesTitle(
                      getCategoryLabel(activeCategoryNode?.name ?? ''),
                    )}
                  </span>
                  <p className="mt-0.5 text-xs font-semibold text-[#CBE6FA]">
                    {id.navbar.subcategoriesHint}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMegaOpen(false)}
                  aria-label={id.navbar.closeCategoriesAria}
                  style={{
                    backgroundColor: '#E52420',
                    boxShadow: '2px 4px 8px rgba(4,28,52,0.32)',
                  }}
                  className="plastic-grain inline-flex h-10 w-10 items-center justify-center text-[#FFF9EB] transition-transform hover:-translate-y-0.5"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {activeCategoryNode && (
                <div className="flex flex-wrap items-center gap-5 pt-1">
                  {/* "Semua <Kategori>" Brick */}
                  <BrickCategoryButton
                    label={id.navbar.allInCategoryCount(
                      getCategoryLabel(activeCategoryNode.name),
                      activeCategoryNode.count,
                    )}
                    color={CATEGORY_TONES[activeCategoryNode.name] ?? 'yellow'}
                    active={urlCategory === activeCategoryNode.name && !urlSubcategory}
                    onClick={() => navigateToCategory(activeCategoryNode.name)}
                  />

                  {/* Dynamic Subcategory Bricks */}
                  {activeCategoryNode.subcategories.map((sub, idx) => (
                    <BrickCategoryButton
                      key={sub.name}
                      label={`${getCategoryLabel(sub.name)} (${sub.count})`}
                      color={SUBCATEGORY_TONE_CYCLE[idx % SUBCATEGORY_TONE_CYCLE.length]}
                      active={
                        urlCategory === activeCategoryNode.name && urlSubcategory === sub.name
                      }
                      onClick={() => navigateToCategory(activeCategoryNode.name, sub.name)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MOBILE DRAWER: Navigation Bricks + Expandable Brick Category Accordion */}
      {mobileOpen && (
        <div
          style={{
            backgroundColor: '#066296',
            boxShadow: '0 18px 34px rgba(4,28,52,0.44)',
          }}
          className="pointer-events-auto plastic-grain mx-auto mt-3 flex max-h-[75vh] max-w-6xl flex-col gap-5 overflow-y-auto p-4 md:hidden"
        >
          <div className="grid grid-cols-2 gap-3">
            <BrickButton
              label={id.navbar.homeUpper}
              color="yellow"
              selectable
              studCount={3}
              studRows={2}
              size="sm"
              selected={isHome}
              onClick={() => {
                setMobileOpen(false);
                navigate('/');
              }}
              className="w-full"
            />
            <BrickButton
              label={id.navbar.allFramesUpper}
              color="red"
              selectable
              studCount={3}
              studRows={2}
              size="sm"
              selected={isFrames && !urlCategory}
              onClick={() => navigateToCategory()}
              className="w-full"
            />
          </div>

          <div className="flex flex-col gap-3">
            <span className="text-xs font-extrabold uppercase tracking-widest text-[#FFE673]">
              {id.navbar.categoriesAndSub}
            </span>

            {categoryTree.map((cat) => {
              const isExpanded = mobileExpandedCat === cat.name;
              const tone = CATEGORY_TONES[cat.name] ?? 'blue';
              const catLabel = getCategoryLabel(cat.name);
              return (
                <div key={cat.name} className="flex flex-col gap-3">
                  <BrickCategoryButton
                    label={`${catLabel} (${cat.count})`}
                    color={tone}
                    active={isExpanded || urlCategory === cat.name}
                    icon={
                      <ChevronRight
                        className={`h-4 w-4 transition-transform duration-200 ${isExpanded ? 'rotate-90' : ''
                          }`}
                      />
                    }
                    onClick={() => setMobileExpandedCat(isExpanded ? null : cat.name)}
                    className="w-full"
                  />

                  {isExpanded && (
                    <div className="flex flex-wrap gap-3 pl-3">
                      <BrickCategoryButton
                        label={id.navbar.allInCategory(catLabel)}
                        color="yellow"
                        active={urlCategory === cat.name && !urlSubcategory}
                        onClick={() => navigateToCategory(cat.name)}
                      />
                      {cat.subcategories.map((sub, idx) => (
                        <BrickCategoryButton
                          key={sub.name}
                          label={`${getCategoryLabel(sub.name)} (${sub.count})`}
                          color={SUBCATEGORY_TONE_CYCLE[idx % SUBCATEGORY_TONE_CYCLE.length]}
                          active={urlCategory === cat.name && urlSubcategory === sub.name}
                          onClick={() => navigateToCategory(cat.name, sub.name)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <BrickButton
            label={id.navbar.howItWorksFull}
            color="blue"
            selectable
            studCount={4}
            studRows={1}
            size="sm"
            selected={isHowItWorks}
            onClick={handleHowItWorks}
            className="w-full"
          />
        </div>
      )}
    </header>
  );
};
